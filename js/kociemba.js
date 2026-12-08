/**
 * Two-phase Rubik's cube solver (Kociemba's algorithm).
 *
 * Faithful JavaScript port of Herbert Kociemba's "cube20" Python reference
 * (GPL-2.0): cubiecube.py, coordcube.py, search.py.
 * https://github.com/herbertkociemba/cube20
 *
 * Phase 1 reduces the cube to the H-subgroup (corners oriented, edges
 * oriented, slice edges in their home positions) using all 18 moves.
 * Phase 2 solves the remainder using only U/D-layer turns and 180-degree
 * turns of the other four faces.
 *
 * Pruning tables and move tables are generated lazily on first use and
 * cached for the lifetime of the process. Generation takes a few seconds.
 */
'use strict';

var Kociemba = (function () {

  // ------------------------------------------------------------------
  // Constants
  // ------------------------------------------------------------------

  // Corner positions
  var URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
  // Edge positions
  var UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7,
      FR = 8, FL = 9, BL = 10, BR = 11;

  // Colors: U=0 R=1 F=2 D=3 L=4 B=5
  var COLOR_KEYS = ['U', 'R', 'F', 'D', 'L', 'B'];
  var COLORS = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };

  // Facelet indices: U1..U9 = 0..8, R1..R9 = 9..17, F = 18..26,
  // D = 27..35, L = 36..44, B = 45..53.

  // cornerFacelet[i]: facelets of corner position i (first one defines orientation)
  var cornerFacelet = [
    [ 8,  9, 20],  // URF: U9 R1 F3
    [ 6, 18, 38],  // UFL: U7 F1 L3
    [ 0, 36, 47],  // ULB: U1 L1 B3
    [ 2, 45, 11],  // UBR: U3 B1 R3
    [29, 26, 15],  // DFR: D3 F9 R7
    [27, 44, 24],  // DLF: D1 L9 F7
    [33, 53, 42],  // DBL: D7 B9 L7
    [35, 17, 51]   // DRB: D9 R9 B7
  ];

  // edgeFacelet[i]: the two facelets of edge position i
  var edgeFacelet = [
    [ 5, 10],  // UR
    [ 7, 19],  // UF
    [ 3, 37],  // UL
    [ 1, 46],  // UB
    [32, 16],  // DR
    [28, 25],  // DF
    [30, 43],  // DL
    [34, 52],  // DB
    [23, 12],  // FR
    [21, 41],  // FL
    [50, 39],  // BL
    [48, 14]   // BR
  ];

  // cornerColor[j]: colors of corner cubie j, first one is the U/D sticker
  var cornerColor = [
    [0, 1, 2],  // URF: U R F
    [0, 2, 4],  // UFL: U F L
    [0, 4, 5],  // ULB: U L B
    [0, 5, 1],  // UBR: U B R
    [3, 2, 1],  // DFR: D F R
    [3, 4, 2],  // DLF: D L F
    [3, 5, 4],  // DBL: D B L
    [3, 1, 5]   // DRB: D R B
  ];

  // edgeColor[j]: colors of edge cubie j
  var edgeColor = [
    [0, 1],  // UR
    [0, 2],  // UF
    [0, 4],  // UL
    [0, 5],  // UB
    [3, 1],  // DR
    [3, 2],  // DF
    [3, 4],  // DL
    [3, 5],  // DB
    [2, 1],  // FR
    [2, 4],  // FL
    [5, 4],  // BL
    [5, 1]   // BR
  ];

  // n choose k
  function Cnk(n, k) {
    if (n < k) return 0;
    if (k > (n >> 1)) k = n - k;
    var s = 1, i = n, j = 1;
    while (i !== n - k) {
      s = (s * i) / j;
      i -= 1;
      j += 1;
    }
    return s;
  }

  function rotateLeft(arr, l, r) {
    var temp = arr[l];
    for (var i = l; i < r; i++) arr[i] = arr[i + 1];
    arr[r] = temp;
  }

  function rotateRight(arr, l, r) {
    var temp = arr[r];
    for (var i = r; i > l; i--) arr[i] = arr[i - 1];
    arr[l] = temp;
  }

  // ------------------------------------------------------------------
  // CubieCube
  // ------------------------------------------------------------------

  function CubieCube(cp, co, ep, eo) {
    this.cp = cp ? cp.slice() : [URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB];
    this.co = co ? co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = ep ? ep.slice() : [UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR];
    this.eo = eo ? eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }

  // Multiply this CubieCube with another cubiecube b, restricted to the
  // corners. Result semantics: "apply self first, then b" (verified against
  // the reference; its docstring "U * B means B then U" is misleading).
  // Only the regular-cube orientation branch is kept: co values are always
  // 0..2 here, so the reference's mirrored-corner branches are dead code.
  CubieCube.prototype.cornerMultiply = function (b) {
    var cPerm = new Array(8);
    var cOri = new Array(8);
    for (var i = 0; i < 8; i++) {
      cPerm[i] = this.cp[b.cp[i]];
      cOri[i] = (this.co[b.cp[i]] + b.co[i]) % 3;
    }
    for (var i = 0; i < 8; i++) {
      this.cp[i] = cPerm[i];
      this.co[i] = cOri[i];
    }
  };

  CubieCube.prototype.edgeMultiply = function (b) {
    var ePerm = new Array(12);
    var eOri = new Array(12);
    for (var i = 0; i < 12; i++) {
      var x = b.ep[i];
      ePerm[i] = this.ep[x];
      eOri[i] = (b.eo[i] + this.eo[x]) % 2;
    }
    for (var i = 0; i < 12; i++) {
      this.ep[i] = ePerm[i];
      this.eo[i] = eOri[i];
    }
  };

  CubieCube.prototype.multiply = function (b) {
    this.cornerMultiply(b);
    this.edgeMultiply(b);
  };

  // ---------------- coordinate getters/setters ----------------

  CubieCube.prototype.getTwist = function () {
    var ret = 0;
    for (var i = URF; i < DRB; i++) ret = (3 * ret + this.co[i]) & 0xffff;
    return ret;
  };

  CubieCube.prototype.setTwist = function (twist) {
    var twistParity = 0;
    for (var i = DRB - 1; i >= URF; i--) {
      this.co[i] = twist % 3;
      twistParity += this.co[i];
      twist = Math.floor(twist / 3);
    }
    this.co[DRB] = (3 - (twistParity % 3)) % 3;
  };

  CubieCube.prototype.getFlip = function () {
    var ret = 0;
    for (var i = UR; i < BR; i++) ret = (2 * ret + this.eo[i]) & 0xffff;
    return ret;
  };

  CubieCube.prototype.setFlip = function (flip) {
    var flipParity = 0;
    for (var i = BR - 1; i >= UR; i--) {
      this.eo[i] = flip % 2;
      flipParity += this.eo[i];
      flip = Math.floor(flip / 2);
    }
    this.eo[BR] = (2 - (flipParity % 2)) % 2;
  };

  CubieCube.prototype.cornerParity = function () {
    var s = 0;
    for (var i = DRB; i > URF; i--) {
      for (var j = i - 1; j >= URF; j--) {
        if (this.cp[j] > this.cp[i]) s += 1;
      }
    }
    return s % 2;
  };

  CubieCube.prototype.edgeParity = function () {
    var s = 0;
    for (var i = BR; i > UR; i--) {
      for (var j = i - 1; j >= UR; j--) {
        if (this.ep[j] > this.ep[i]) s += 1;
      }
    }
    return s % 2;
  };

  CubieCube.prototype.getFRtoBR = function () {
    var a = 0, x = 0;
    var edge4 = new Array(4);
    for (var j = BR; j >= UR; j--) {
      if (FR <= this.ep[j] && this.ep[j] <= BR) {
        a += Cnk(11 - j, x + 1);
        edge4[3 - x] = this.ep[j];
        x += 1;
      }
    }
    var b = 0;
    for (var j = 3; j >= 1; j--) {
      var k = 0;
      while (edge4[j] !== j + 8) {
        rotateLeft(edge4, 0, j);
        k += 1;
      }
      b = (j + 1) * b + k;
    }
    return (24 * a + b) & 0xffff;
  };

  CubieCube.prototype.setFRtoBR = function (idx) {
    var sliceEdge = [FR, FL, BL, BR];
    var otherEdge = [UR, UF, UL, UB, DR, DF, DL, DB];
    var b = idx % 24;
    var a = Math.floor(idx / 24);
    for (var i = 0; i < 12; i++) this.ep[i] = DB; // invalidate all edges

    for (var j = 1; j < 4; j++) {
      var k = b % (j + 1);
      b = Math.floor(b / (j + 1));
      while (k > 0) {
        k -= 1;
        rotateRight(sliceEdge, 0, j);
      }
    }
    var x = 3;
    for (var j = UR; j <= BR; j++) {
      if (a - Cnk(11 - j, x + 1) >= 0) {
        this.ep[j] = sliceEdge[3 - x];
        a -= Cnk(11 - j, x + 1);
        x -= 1;
      }
    }
    x = 0;
    for (var j = UR; j <= BR; j++) {
      if (this.ep[j] === DB) {
        this.ep[j] = otherEdge[x];
        x += 1;
      }
    }
  };

  CubieCube.prototype.getURFtoDLF = function () {
    var a = 0, x = 0;
    var corner6 = [];
    for (var j = URF; j <= DRB; j++) {
      if (this.cp[j] <= DLF) {
        a += Cnk(j, x + 1);
        corner6.push(this.cp[j]);
        x += 1;
      }
    }
    var b = 0;
    for (var j = 5; j >= 1; j--) {
      var k = 0;
      while (corner6[j] !== j) {
        rotateLeft(corner6, 0, j);
        k += 1;
      }
      b = (j + 1) * b + k;
    }
    return (720 * a + b) & 0xffff;
  };

  CubieCube.prototype.setURFtoDLF = function (idx) {
    var corner6 = [URF, UFL, ULB, UBR, DFR, DLF];
    var otherCorner = [DBL, DRB];
    var b = idx % 720;
    var a = Math.floor(idx / 720);
    for (var i = 0; i < 8; i++) this.cp[i] = DRB; // invalidate all corners

    for (var j = 1; j < 6; j++) {
      var k = b % (j + 1);
      b = Math.floor(b / (j + 1));
      while (k > 0) {
        k -= 1;
        rotateRight(corner6, 0, j);
      }
    }
    var x = 5;
    for (var j = 7; j >= 0; j--) {
      if (a - Cnk(j, x + 1) >= 0) {
        this.cp[j] = corner6[x];
        a -= Cnk(j, x + 1);
        x -= 1;
      }
    }
    x = 0;
    for (var j = 0; j < 8; j++) {
      if (this.cp[j] === DRB) {
        this.cp[j] = otherCorner[x];
        x += 1;
      }
    }
  };

  CubieCube.prototype.getURtoDF = function () {
    var a = 0, x = 0;
    var edge6 = [];
    for (var j = UR; j <= BR; j++) {
      if (this.ep[j] <= DF) {
        a += Cnk(j, x + 1);
        edge6.push(this.ep[j]);
        x += 1;
      }
    }
    var b = 0;
    for (var j = 5; j >= 1; j--) {
      var k = 0;
      while (edge6[j] !== j) {
        rotateLeft(edge6, 0, j);
        k += 1;
      }
      b = (j + 1) * b + k;
    }
    return 720 * a + b;
  };

  CubieCube.prototype.setURtoDF = function (idx) {
    var edge6 = [UR, UF, UL, UB, DR, DF];
    var otherEdge = [DL, DB, FR, FL, BL, BR];
    var b = idx % 720;
    var a = Math.floor(idx / 720);
    for (var i = 0; i < 12; i++) this.ep[i] = BR; // invalidate all edges

    for (var j = 1; j < 6; j++) {
      var k = b % (j + 1);
      b = Math.floor(b / (j + 1));
      while (k > 0) {
        k -= 1;
        rotateRight(edge6, 0, j);
      }
    }
    var x = 5;
    for (var j = BR; j >= 0; j--) {
      if (a - Cnk(j, x + 1) >= 0) {
        this.ep[j] = edge6[x];
        a -= Cnk(j, x + 1);
        x -= 1;
      }
    }
    x = 0;
    for (var j = UR; j <= BR; j++) {
      if (this.ep[j] === BR) {
        this.ep[j] = otherEdge[x];
        x += 1;
      }
    }
  };

  CubieCube.prototype.getURtoUL = function () {
    var a = 0, x = 0;
    var edge3 = [];
    for (var j = UR; j <= BR; j++) {
      if (this.ep[j] <= UL) {
        a += Cnk(j, x + 1);
        edge3.push(this.ep[j]);
        x += 1;
      }
    }
    var b = 0;
    for (var j = 2; j >= 1; j--) {
      var k = 0;
      while (edge3[j] !== j) {
        rotateLeft(edge3, 0, j);
        k += 1;
      }
      b = (j + 1) * b + k;
    }
    return (6 * a + b) & 0xffff;
  };

  CubieCube.prototype.setURtoUL = function (idx) {
    var edge3 = [UR, UF, UL];
    var b = idx % 6;
    var a = Math.floor(idx / 6);
    for (var i = 0; i < 12; i++) this.ep[i] = BR; // invalidate all edges

    for (var j = 1; j < 3; j++) {
      var k = b % (j + 1);
      b = Math.floor(b / (j + 1));
      while (k > 0) {
        k -= 1;
        rotateRight(edge3, 0, j);
      }
    }
    var x = 2;
    for (var j = BR; j >= 0; j--) {
      if (a - Cnk(j, x + 1) >= 0) {
        this.ep[j] = edge3[x];
        a -= Cnk(j, x + 1);
        x -= 1;
      }
    }
  };

  CubieCube.prototype.getUBtoDF = function () {
    var a = 0, x = 0;
    var edge3 = [];
    for (var j = UR; j <= BR; j++) {
      if (UB <= this.ep[j] && this.ep[j] <= DF) {
        a += Cnk(j, x + 1);
        edge3.push(this.ep[j]);
        x += 1;
      }
    }
    var b = 0;
    for (var j = 2; j >= 1; j--) {
      var k = 0;
      while (edge3[j] !== UB + j) {
        rotateLeft(edge3, 0, j);
        k += 1;
      }
      b = (j + 1) * b + k;
    }
    return (6 * a + b) & 0xffff;
  };

  CubieCube.prototype.setUBtoDF = function (idx) {
    var edge3 = [UB, DR, DF];
    var b = idx % 6;
    var a = Math.floor(idx / 6);
    for (var i = 0; i < 12; i++) this.ep[i] = BR; // invalidate all edges

    for (var j = 1; j < 3; j++) {
      var k = b % (j + 1);
      b = Math.floor(b / (j + 1));
      while (k > 0) {
        k -= 1;
        rotateRight(edge3, 0, j);
      }
    }
    var x = 2;
    for (var j = BR; j >= 0; j--) {
      if (a - Cnk(j, x + 1) >= 0) {
        this.ep[j] = edge3[x];
        a -= Cnk(j, x + 1);
        x -= 1;
      }
    }
  };

  // Check a cubiecube for solvability. Returns 0 if solvable, else error code.
  CubieCube.prototype.verify = function () {
    var sum = 0;
    var edgeCount = new Array(12).fill(0);
    for (var i = 0; i < 12; i++) edgeCount[this.ep[i]] += 1;
    for (var i = 0; i < 12; i++) if (edgeCount[i] !== 1) return -2;

    sum = 0;
    for (var i = 0; i < 12; i++) sum += this.eo[i];
    if (sum % 2 !== 0) return -3;

    var cornerCount = new Array(8).fill(0);
    for (var i = 0; i < 8; i++) cornerCount[this.cp[i]] += 1;
    for (var i = 0; i < 8; i++) if (cornerCount[i] !== 1) return -4;

    sum = 0;
    for (var i = 0; i < 8; i++) sum += this.co[i];
    if (sum % 3 !== 0) return -5;

    if ((this.edgeParity() ^ this.cornerParity()) !== 0) return -6;

    return 0;
  };

  // Facelet-string representation (54 chars)
  CubieCube.prototype.toFacelets = function () {
    var f = new Array(54);
    f[4] = 0; f[13] = 1; f[22] = 2; f[31] = 3; f[40] = 4; f[49] = 5;
    for (var i = 0; i < 8; i++) {
      var j = this.cp[i];
      var ori = this.co[i];
      for (var n = 0; n < 3; n++) {
        f[cornerFacelet[i][(n + ori) % 3]] = cornerColor[j][n];
      }
    }
    for (var i = 0; i < 12; i++) {
      var ori = this.eo[i];
      for (var n = 0; n < 2; n++) {
        f[edgeFacelet[i][(n + ori) % 2]] = edgeColor[this.ep[i]][n];
      }
    }
    var s = '';
    for (var i = 0; i < 54; i++) s += COLOR_KEYS[f[i]];
    return s;
  };

  // ------------------------------------------------------------------
  // The 6 basic moves (reference literals, transcribed verbatim)
  // ------------------------------------------------------------------

  var moveCube = [
    new CubieCube(
      [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB],
      [0, 0, 0, 0, 0, 0, 0, 0],
      [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR],
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    new CubieCube(
      [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR],
      [2, 0, 0, 1, 1, 0, 0, 2],
      [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR],
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    new CubieCube(
      [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB],
      [1, 2, 0, 0, 2, 1, 0, 0],
      [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR],
      [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0]),
    new CubieCube(
      [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR],
      [0, 0, 0, 0, 0, 0, 0, 0],
      [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR],
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    new CubieCube(
      [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB],
      [0, 1, 2, 0, 0, 2, 1, 0],
      [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR],
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    new CubieCube(
      [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL],
      [0, 0, 1, 2, 0, 0, 2, 1],
      [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB],
      [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1])
  ];

  // Permutation of the six edges UR,UF,UL,UB,DR,DF from the two phase-1
  // edge coordinates (merge table helper; reference getURtoDF free function)
  function getURtoDF(idx1, idx2) {
    var a = new CubieCube();
    var b = new CubieCube();
    a.setURtoUL(idx1);
    b.setUBtoDF(idx2);
    for (var i = 0; i < 8; i++) {
      if (a.ep[i] !== BR) {
        if (b.ep[i] !== BR) return -1; // collision
        else b.ep[i] = a.ep[i];
      }
    }
    return b.getURtoDF();
  }

  // ------------------------------------------------------------------
  // Facelet string -> CubieCube (reference FaceCube.toCubieCube)
  // ------------------------------------------------------------------

  function faceletsToCubieCube(facelets) {
    var f = new Array(54);
    for (var i = 0; i < 54; i++) f[i] = COLORS[facelets[i]];

    var cc = new CubieCube();
    for (var i = 0; i < 8; i++) cc.cp[i] = URF;  // invalidate corners
    for (var i = 0; i < 12; i++) cc.ep[i] = UR;  // and edges

    for (var i = 0; i < 8; i++) {
      // get the colors of the cubie at corner i, starting with U/D
      var ori = 0;
      for (var o = 0; o < 3; o++) {
        if (f[cornerFacelet[i][o]] === 0 /*U*/ || f[cornerFacelet[i][o]] === 3 /*D*/) {
          ori = o;
          break;
        }
      }
      var col1 = f[cornerFacelet[i][(ori + 1) % 3]];
      var col2 = f[cornerFacelet[i][(ori + 2) % 3]];

      for (var j = 0; j < 8; j++) {
        if (col1 === cornerColor[j][1] && col2 === cornerColor[j][2]) {
          cc.cp[i] = j;
          cc.co[i] = ori % 3;
          break;
        }
      }
    }

    for (var i = 0; i < 12; i++) {
      for (var j = 0; j < 12; j++) {
        if (f[edgeFacelet[i][0]] === edgeColor[j][0] &&
            f[edgeFacelet[i][1]] === edgeColor[j][1]) {
          cc.ep[i] = j;
          cc.eo[i] = 0;
          break;
        }
        if (f[edgeFacelet[i][0]] === edgeColor[j][1] &&
            f[edgeFacelet[i][1]] === edgeColor[j][0]) {
          cc.ep[i] = j;
          cc.eo[i] = 1;
          break;
        }
      }
    }
    return cc;
  }

  // ------------------------------------------------------------------
  // Table generation (lazy, cached)
  // ------------------------------------------------------------------

  var N_TWIST = 2187;    // 3^7 corner orientations
  var N_FLIP = 2048;     // 2^11 edge flips
  var N_SLICE1 = 495;    // 12 choose 4 positions of FR,FL,BL,BR
  var N_SLICE2 = 24;     // 4! permutations of slice edges in phase 2
  var N_PARITY = 2;
  var N_URFtoDLF = 20160;
  var N_FRtoBR = 11880;
  var N_URtoUL = 1320;
  var N_UBtoDF = 1320;
  var N_URtoDF = 20160;
  var N_MOVE = 18;

  var tables = null; // populated by buildTables()

  function setPruning(table, index, value) {
    // Two values stored in one byte (reference setPruning)
    if ((index & 1) === 0) {
      table[index >> 1] = (table[index >> 1] & 0xf0) | value;
    } else {
      table[index >> 1] = (table[index >> 1] & 0x0f) | (value << 4);
    }
  }

  function getPruning(table, index) {
    if ((index & 1) === 0) {
      return table[index >> 1] & 0x0f;
    }
    return (table[index >> 1] & 0xf0) >> 4;
  }

  // BFS over a pruning table. Same values as the reference's full rescan,
  // but only expands the current frontier (same result, much faster).
  function bfsPruning(size, table, expand) {
    var depth = 0;
    setPruning(table, 0, 0);
    var done = 1;
    var frontier = [0];
    while (done !== size) {
      var next = [];
      for (var fi = 0; fi < frontier.length; fi++) {
        var i = frontier[fi];
        expand(i, depth, table, next);
      }
      done += next.length;
      frontier = next;
      depth += 1;
      if (frontier.length === 0 && done !== size) {
        throw new Error('pruning BFS did not cover the state space');
      }
    }
  }

  // Phase-2 pruning move set: skip R,R',F,F',L,L',B,B' (mv 3,5,6,8,12,14,15,17)
  var PHASE2_SKIP = [3, 5, 6, 8, 12, 14, 15, 17];
  function isPhase2Move(j) { return PHASE2_SKIP.indexOf(j) === -1; }

  function buildTables(progress) {
    function report(name, frac) {
      if (progress) progress(name, frac);
    }

    var t = {};

    // ---- twistMove ----
    report('twistMove', 0);
    var twistMove = new Uint16Array(N_TWIST * N_MOVE);
    var a = new CubieCube();
    for (var i = 0; i < N_TWIST; i++) {
      a.setTwist(i);
      for (var j = 0; j < 6; j++) {
        for (var k = 0; k < 3; k++) {
          a.cornerMultiply(moveCube[j]);
          twistMove[i * N_MOVE + 3 * j + k] = a.getTwist();
        }
        a.cornerMultiply(moveCube[j]); // 4th faceturn restores
      }
    }
    t.twistMove = twistMove;

    // ---- flipMove ----
    report('flipMove', 0);
    var flipMove = new Uint16Array(N_FLIP * N_MOVE);
    a = new CubieCube();
    for (var i = 0; i < N_FLIP; i++) {
      a.setFlip(i);
      for (var j = 0; j < 6; j++) {
        for (var k = 0; k < 3; k++) {
          a.edgeMultiply(moveCube[j]);
          flipMove[i * N_MOVE + 3 * j + k] = a.getFlip();
        }
        a.edgeMultiply(moveCube[j]);
      }
    }
    t.flipMove = flipMove;

    // ---- parityMove (literal) ----
    t.parityMove = [
      [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
      [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]
    ];

    // ---- FRtoBR_Move ----
    report('FRtoBR_Move', 0);
    var FRtoBR_Move = new Uint16Array(N_FRtoBR * N_MOVE);
    a = new CubieCube();
    for (var i = 0; i < N_FRtoBR; i++) {
      a.setFRtoBR(i);
      for (var j = 0; j < 6; j++) {
        for (var k = 0; k < 3; k++) {
          a.edgeMultiply(moveCube[j]);
          FRtoBR_Move[i * N_MOVE + 3 * j + k] = a.getFRtoBR();
        }
        a.edgeMultiply(moveCube[j]);
      }
    }
    t.FRtoBR_Move = FRtoBR_Move;

    // ---- URFtoDLF_Move ----
    report('URFtoDLF_Move', 0);
    var URFtoDLF_Move = new Uint16Array(N_URFtoDLF * N_MOVE);
    a = new CubieCube();
    for (var i = 0; i < N_URFtoDLF; i++) {
      a.setURFtoDLF(i);
      for (var j = 0; j < 6; j++) {
        for (var k = 0; k < 3; k++) {
          a.cornerMultiply(moveCube[j]);
          URFtoDLF_Move[i * N_MOVE + 3 * j + k] = a.getURFtoDLF();
        }
        a.cornerMultiply(moveCube[j]);
      }
    }
    t.URFtoDLF_Move = URFtoDLF_Move;

    // ---- URtoDF_Move ----
    report('URtoDF_Move', 0);
    var URtoDF_Move = new Uint16Array(N_URtoDF * N_MOVE);
    a = new CubieCube();
    for (var i = 0; i < N_URtoDF; i++) {
      a.setURtoDF(i);
      for (var j = 0; j < 6; j++) {
        for (var k = 0; k < 3; k++) {
          a.edgeMultiply(moveCube[j]);
          URtoDF_Move[i * N_MOVE + 3 * j + k] = a.getURtoDF();
        }
        a.edgeMultiply(moveCube[j]);
      }
    }
    t.URtoDF_Move = URtoDF_Move;

    // ---- URtoUL_Move / UBtoDF_Move ----
    report('URtoUL_Move', 0);
    var URtoUL_Move = new Uint16Array(N_URtoUL * N_MOVE);
    a = new CubieCube();
    for (var i = 0; i < N_URtoUL; i++) {
      a.setURtoUL(i);
      for (var j = 0; j < 6; j++) {
        for (var k = 0; k < 3; k++) {
          a.edgeMultiply(moveCube[j]);
          URtoUL_Move[i * N_MOVE + 3 * j + k] = a.getURtoUL();
        }
        a.edgeMultiply(moveCube[j]);
      }
    }
    t.URtoUL_Move = URtoUL_Move;

    report('UBtoDF_Move', 0);
    var UBtoDF_Move = new Uint16Array(N_UBtoDF * N_MOVE);
    a = new CubieCube();
    for (var i = 0; i < N_UBtoDF; i++) {
      a.setUBtoDF(i);
      for (var j = 0; j < 6; j++) {
        for (var k = 0; k < 3; k++) {
          a.edgeMultiply(moveCube[j]);
          UBtoDF_Move[i * N_MOVE + 3 * j + k] = a.getUBtoDF();
        }
        a.edgeMultiply(moveCube[j]);
      }
    }
    t.UBtoDF_Move = UBtoDF_Move;

    // ---- MergeURtoULandUBtoDF ----
    report('Merge', 0);
    var Merge = new Int16Array(336 * 336);
    for (var u = 0; u < 336; u++) {
      for (var v = 0; v < 336; v++) {
        Merge[u * 336 + v] = getURtoDF(u, v);
      }
    }
    t.MergeURtoULandUBtoDF = Merge;

    // ---- Phase 2 pruning tables ----
    // Slice_URFtoDLF_Parity_Prun: (URFtoDLF, FRtoBR, parity)
    report('Slice_URFtoDLF_Parity_Prun', 0);
    var size2 = N_SLICE2 * N_URFtoDLF * N_PARITY; // 967680
    var prUNF = new Int8Array(size2 >> 1).fill(-1);
    bfsPruning(size2, prUNF, function (i, depth, table, next) {
      var parity = i % 2;
      var URFtoDLF = ((i / 2) | 0) / N_SLICE2 | 0;
      var slice = ((i / 2) | 0) % N_SLICE2;
      for (var j = 0; j < N_MOVE; j++) {
        if (!isPhase2Move(j)) continue;
        var newSlice = FRtoBR_Move[slice * N_MOVE + j];
        var newURFtoDLF = URFtoDLF_Move[URFtoDLF * N_MOVE + j];
        var newParity = t.parityMove[parity][j];
        var ni = (N_SLICE2 * newURFtoDLF + newSlice) * 2 + newParity;
        if (getPruning(table, ni) === 0x0f) {
          setPruning(table, ni, (depth + 1) & 0xff);
          next.push(ni);
        }
      }
    });
    t.Slice_URFtoDLF_Parity_Prun = prUNF;

    // Slice_URtoDF_Parity_Prun: (URtoDF, FRtoBR, parity)
    report('Slice_URtoDF_Parity_Prun', 0);
    var prURtoDF = new Int8Array(size2 >> 1).fill(-1);
    bfsPruning(size2, prURtoDF, function (i, depth, table, next) {
      var parity = i % 2;
      var URtoDF = ((i / 2) | 0) / N_SLICE2 | 0;
      var slice = ((i / 2) | 0) % N_SLICE2;
      for (var j = 0; j < N_MOVE; j++) {
        if (!isPhase2Move(j)) continue;
        var newSlice = FRtoBR_Move[slice * N_MOVE + j];
        var newURtoDF = URtoDF_Move[URtoDF * N_MOVE + j];
        var newParity = t.parityMove[parity][j];
        var ni = (N_SLICE2 * newURtoDF + newSlice) * 2 + newParity;
        if (getPruning(table, ni) === 0x0f) {
          setPruning(table, ni, (depth + 1) & 0xff);
          next.push(ni);
        }
      }
    });
    t.Slice_URtoDF_Parity_Prun = prURtoDF;

    // ---- Phase 1 pruning tables (all 18 moves) ----
    // Slice_Twist_Prun: (twist, slice-position)
    report('Slice_Twist_Prun', 0);
    var sizeT = N_SLICE1 * N_TWIST; // 1082565 (odd -> extra byte)
    var prTwist = new Int8Array((sizeT / 2 | 0) + 1).fill(-1);
    bfsPruning(sizeT, prTwist, function (i, depth, table, next) {
      var twist = (i / N_SLICE1) | 0;
      var slice = i % N_SLICE1;
      for (var j = 0; j < N_MOVE; j++) {
        var newSlice = (FRtoBR_Move[slice * 24 * N_MOVE + j] / 24) | 0;
        var newTwist = twistMove[twist * N_MOVE + j];
        var ni = N_SLICE1 * newTwist + newSlice;
        if (getPruning(table, ni) === 0x0f) {
          setPruning(table, ni, (depth + 1) & 0xff);
          next.push(ni);
        }
      }
    });
    t.Slice_Twist_Prun = prTwist;

    // Slice_Flip_Prun: (flip, slice-position)
    report('Slice_Flip_Prun', 0);
    var sizeF = N_SLICE1 * N_FLIP; // 1013760
    var prFlip = new Int8Array(sizeF >> 1).fill(-1);
    bfsPruning(sizeF, prFlip, function (i, depth, table, next) {
      var flip = (i / N_SLICE1) | 0;
      var slice = i % N_SLICE1;
      for (var j = 0; j < N_MOVE; j++) {
        var newSlice = (FRtoBR_Move[slice * 24 * N_MOVE + j] / 24) | 0;
        var newFlip = flipMove[flip * N_MOVE + j];
        var ni = N_SLICE1 * newFlip + newSlice;
        if (getPruning(table, ni) === 0x0f) {
          setPruning(table, ni, (depth + 1) & 0xff);
          next.push(ni);
        }
      }
    });
    t.Slice_Flip_Prun = prFlip;

    report('done', 1);
    return t;
  }

  function ensureTables(progress) {
    if (!tables) tables = buildTables(progress);
    return tables;
  }

  // ------------------------------------------------------------------
  // The solver (reference Search.solution / Search.totalDepth)
  // ------------------------------------------------------------------

  var ax_to_s = ['U', 'R', 'F', 'D', 'L', 'B'];
  var po_to_s = ['', ' ', '2 ', "' "];

  function solutionToString(ax, po, length, depthPhase1) {
    var s = '';
    for (var i = 0; i < length; i++) {
      s += ax_to_s[ax[i]];
      s += po_to_s[po[i]];
      if (depthPhase1 !== undefined && depthPhase1 !== null && i === depthPhase1 - 1) {
        s += '. ';
      }
    }
    return s;
  }

  /**
   * Solve a cube given as a 54-character facelet string.
   * Facelet order: U1..U9 R1..R9 F1..F9 D1..D9 L1..L9 B1..B9,
   * each character one of U R F D L B.
   *
   * options: { maxDepth (default 24), timeoutMs (default 10000),
   *            useSeparator (default false), progress (callback) }
   *
   * Returns { moves: number[], text: string, error: string|null }
   * moves[i] is a move index 0..17: face = floor(mv/3), power = mv%3 + 1.
   */
  function solve(facelets, options) {
    options = options || {};
    var maxDepth = options.maxDepth || 24;
    var timeoutMs = options.timeoutMs || 10000;
    var useSeparator = !!options.useSeparator;
    var progress = options.progress || null;

    var t = ensureTables(progress);

    // +++++++++++++++++++++check for wrong input +++++++++++++++++++++++++++++
    var count = [0, 0, 0, 0, 0, 0];
    for (var i = 0; i < 54; i++) {
      var c = facelets[i];
      if (!(c in COLORS)) return { moves: [], text: '', error: 'Error 1' };
      count[COLORS[c]] += 1;
    }
    for (var i = 0; i < 6; i++) {
      if (count[i] !== 9) return { moves: [], text: '', error: 'Error 1' };
    }

    var cc = faceletsToCubieCube(facelets);
    var v = cc.verify();
    if (v !== 0) {
      return { moves: [], text: '', error: 'Error ' + Math.abs(v) };
    }

    // +++++++++++++++++++++++ initialization +++++++++++++++++++++++++++++++++
    var twist0 = cc.getTwist();
    var flip0 = cc.getFlip();
    var parity0 = cc.cornerParity();
    var FRtoBR0 = cc.getFRtoBR();
    var URFtoDLF0 = cc.getURFtoDLF();
    var URtoUL0 = cc.getURtoUL();
    var UBtoDF0 = cc.getUBtoDF();

    var ax = new Int8Array(31);
    var po = new Int8Array(31);
    var flip = new Int32Array(31);
    var twist = new Int32Array(31);
    var slice = new Int32Array(31);
    var parity = new Int32Array(31);
    var URFtoDLF = new Int32Array(31);
    var FRtoBR = new Int32Array(31);
    var URtoUL = new Int32Array(31);
    var UBtoDF = new Int32Array(31);
    var URtoDF = new Int32Array(31);
    var minDistPhase1 = new Int32Array(31);
    var minDistPhase2 = new Int32Array(31);

    po[0] = 0;
    ax[0] = 0;
    flip[0] = flip0;
    twist[0] = twist0;
    parity[0] = parity0;
    slice[0] = Math.floor(FRtoBR0 / 24);
    URFtoDLF[0] = URFtoDLF0;
    FRtoBR[0] = FRtoBR0;
    URtoUL[0] = URtoUL0;
    UBtoDF[0] = UBtoDF0;

    minDistPhase1[1] = 1; // else failure for depth=1, n=0
    var mv = 0;
    var n = 0;
    var busy = false;
    var depthPhase1 = 1;

    var tStart = Date.now();

    // totalDepth as a closure (reference Search.totalDepth)
    function totalDepth(depthPhase1) {
      var mv2 = 0, d1 = 0, d2 = 0;
      var maxDepthPhase2 = Math.min(10, maxDepth - depthPhase1); // allow only max 10 moves in phase 2
      for (var i = 0; i < depthPhase1; i++) {
        mv2 = 3 * ax[i] + po[i] - 1;
        URFtoDLF[i + 1] = t.URFtoDLF_Move[URFtoDLF[i] * N_MOVE + mv2];
        FRtoBR[i + 1] = t.FRtoBR_Move[FRtoBR[i] * N_MOVE + mv2];
        parity[i + 1] = t.parityMove[parity[i]][mv2];
      }

      d1 = getPruning(t.Slice_URFtoDLF_Parity_Prun,
        (N_SLICE2 * URFtoDLF[depthPhase1] + FRtoBR[depthPhase1]) * 2 + parity[depthPhase1]);
      if (d1 > maxDepthPhase2) return -1;

      for (var i = 0; i < depthPhase1; i++) {
        mv2 = 3 * ax[i] + po[i] - 1;
        URtoUL[i + 1] = t.URtoUL_Move[URtoUL[i] * N_MOVE + mv2];
        UBtoDF[i + 1] = t.UBtoDF_Move[UBtoDF[i] * N_MOVE + mv2];
      }

      URtoDF[depthPhase1] = t.MergeURtoULandUBtoDF[URtoUL[depthPhase1] * 336 + UBtoDF[depthPhase1]];

      d2 = getPruning(t.Slice_URtoDF_Parity_Prun,
        (N_SLICE2 * URtoDF[depthPhase1] + FRtoBR[depthPhase1]) * 2 + parity[depthPhase1]);
      if (d2 > maxDepthPhase2) return -1;

      minDistPhase2[depthPhase1] = Math.max(d1, d2);
      if (minDistPhase2[depthPhase1] === 0) return depthPhase1; // already solved

      // now set up search
      var depthPhase2 = 1;
      n = depthPhase1;
      busy = false;
      po[depthPhase1] = 0;
      ax[depthPhase1] = 0;
      minDistPhase2[n + 1] = 1; // else failure for depthPhase2=1, n=0

      while (true) {
        while (true) {
          if (depthPhase1 + depthPhase2 - n > minDistPhase2[n + 1] && !busy) {
            if (ax[n] === 0 || ax[n] === 3) { // Initialize next move
              n += 1;
              ax[n] = 1;
              po[n] = 2;
            } else {
              n += 1;
              ax[n] = 0;
              po[n] = 1;
            }
          } else {
            if (ax[n] === 0 || ax[n] === 3) {
              po[n] += 1;
            } else {
              po[n] += 2;
            }
            if (po[n] > 3) {
              while (true) {
                // increment axis
                ax[n] += 1;
                if (ax[n] > 5) {
                  if (n === depthPhase1) {
                    if (depthPhase2 >= maxDepthPhase2) {
                      return -1;
                    } else {
                      depthPhase2 += 1;
                      ax[n] = 0;
                      po[n] = 1;
                      busy = false;
                      break;
                    }
                  } else {
                    n -= 1;
                    busy = true;
                    break;
                  }
                } else {
                  if (ax[n] === 0 || ax[n] === 3) {
                    po[n] = 1;
                  } else {
                    po[n] = 2;
                  }
                  busy = false;
                }

                if (!(n !== depthPhase1 &&
                      (ax[n - 1] === ax[n] || ax[n - 1] - 3 === ax[n]))) {
                  break;
                }
              }
            } else {
              busy = false;
            }
          }
          if (!busy) break;
        }

        // +++++++++++++ compute new coordinates and new minDist ++++++++++
        mv2 = 3 * ax[n] + po[n] - 1;

        URFtoDLF[n + 1] = t.URFtoDLF_Move[URFtoDLF[n] * N_MOVE + mv2];
        FRtoBR[n + 1] = t.FRtoBR_Move[FRtoBR[n] * N_MOVE + mv2];
        parity[n + 1] = t.parityMove[parity[n]][mv2];
        URtoDF[n + 1] = t.URtoDF_Move[URtoDF[n] * N_MOVE + mv2];

        minDistPhase2[n + 1] = Math.max(
          getPruning(t.Slice_URtoDF_Parity_Prun,
            (N_SLICE2 * URtoDF[n + 1] + FRtoBR[n + 1]) * 2 + parity[n + 1]),
          getPruning(t.Slice_URFtoDLF_Parity_Prun,
            (N_SLICE2 * URFtoDLF[n + 1] + FRtoBR[n + 1]) * 2 + parity[n + 1])
        );
        // ++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++

        if (minDistPhase2[n + 1] === 0) break;
      }

      return depthPhase1 + depthPhase2;
    }

    // +++++++++++++++++++ Main loop ++++++++++++++++++++++++++++++++++++++++++
    while (true) {
      while (true) {
        if (depthPhase1 - n > minDistPhase1[n + 1] && !busy) {
          if (ax[n] === 0 || ax[n] === 3) { // Initialize next move
            n += 1;
            ax[n] = 1;
          } else {
            n += 1;
            ax[n] = 0;
          }
          po[n] = 1;
        } else {
          po[n] += 1;
          if (po[n] > 3) {
            while (true) {
              // increment axis
              ax[n] += 1;
              if (ax[n] > 5) {
                if (Date.now() - tStart > timeoutMs) {
                  return { moves: [], text: '', error: 'Error 8' };
                }
                if (n === 0) {
                  if (depthPhase1 >= maxDepth) {
                    return { moves: [], text: '', error: 'Error 7' };
                  } else {
                    depthPhase1 += 1;
                    ax[n] = 0;
                    po[n] = 1;
                    busy = false;
                    break;
                  }
                } else {
                  n -= 1;
                  busy = true;
                  break;
                }
              } else {
                po[n] = 1;
                busy = false;
              }

              if (!(n !== 0 &&
                    (ax[n - 1] === ax[n] || ax[n - 1] - 3 === ax[n]))) {
                break;
              }
            }
          } else {
            busy = false;
          }
        }
        if (!busy) break;
      }

      // +++++++++++++ compute new coordinates and new minDistPhase1 ++++++++++
      // if minDistPhase1 =0, the H subgroup is reached
      mv = 3 * ax[n] + po[n] - 1;
      flip[n + 1] = t.flipMove[flip[n] * N_MOVE + mv];
      twist[n + 1] = t.twistMove[twist[n] * N_MOVE + mv];
      slice[n + 1] = (t.FRtoBR_Move[slice[n] * 24 * N_MOVE + mv] / 24) | 0;
      minDistPhase1[n + 1] = Math.max(
        getPruning(t.Slice_Flip_Prun, N_SLICE1 * flip[n + 1] + slice[n + 1]),
        getPruning(t.Slice_Twist_Prun, N_SLICE1 * twist[n + 1] + slice[n + 1])
      );
      // ++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++

      if (minDistPhase1[n + 1] === 0 && n >= depthPhase1 - 5) {
        minDistPhase1[n + 1] = 10; // instead of 10 any value >5 is possible
        if (n === depthPhase1 - 1) {
          var s = totalDepth(depthPhase1);
          if (s >= 0) {
            if (s === depthPhase1 ||
                (ax[depthPhase1 - 1] !== ax[depthPhase1] &&
                 ax[depthPhase1 - 1] !== ax[depthPhase1] + 3)) {
              var text = solutionToString(ax, po, s, useSeparator ? depthPhase1 : null);
              var moves = [];
              for (var i = 0; i < s; i++) moves.push(3 * ax[i] + po[i] - 1);
              return { moves: moves, text: text, error: null };
            }
          }
        }
      }
    }
  }

  // ------------------------------------------------------------------

  return {
    solve: solve,
    // exposed for tests / UI
    CubieCube: CubieCube,
    moveCube: moveCube,
    faceletsToCubieCube: faceletsToCubieCube,
    cornerFacelet: cornerFacelet,
    edgeFacelet: edgeFacelet,
    getPruning: getPruning,
    N_MOVE: N_MOVE,
    COLORS: COLORS,
    COLOR_KEYS: COLOR_KEYS
  };

})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Kociemba;
}