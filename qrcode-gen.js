/**
 * Pure-JS ISO/IEC 18004 QR Code Encoder (Versions 1..20, EC Level L, UTF-8 ECI)
 * Zero external dependencies - 100% Offline Capable
 * Accurately encodes Vietnamese vehicle manifest & quantities into scannable 2D matrix
 */

(function () {
  // Version table for EC Level L: [totalCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, alignCoords]
  const VERSION_TABLE_L = [
    null,
    [26, 7, 1, 19, 0, 0, []],
    [44, 10, 1, 34, 0, 0, [6, 18]],
    [70, 15, 1, 55, 0, 0, [6, 22]],
    [100, 20, 1, 80, 0, 0, [6, 26]],
    [134, 26, 1, 108, 0, 0, [6, 30]],
    [172, 18, 2, 68, 0, 0, [6, 34]],
    [196, 20, 2, 78, 0, 0, [6, 22, 38]],
    [242, 24, 2, 97, 0, 0, [6, 24, 42]],
    [292, 30, 2, 116, 0, 0, [6, 26, 46]],
    [346, 18, 2, 68, 2, 69, [6, 28, 50]],
    [404, 20, 4, 81, 0, 0, [6, 30, 54]],
    [466, 24, 2, 92, 2, 93, [6, 32, 58]],
    [532, 26, 4, 107, 0, 0, [6, 34, 62]],
    [581, 30, 3, 115, 1, 116, [6, 26, 46, 66]],
    [655, 22, 5, 87, 1, 88, [6, 26, 48, 70]],
    [733, 24, 5, 98, 1, 99, [6, 26, 50, 74]],
    [815, 28, 1, 107, 5, 108, [6, 30, 54, 78]],
    [901, 30, 5, 120, 1, 121, [6, 30, 56, 82]],
    [991, 28, 3, 113, 4, 114, [6, 30, 58, 86]],
    [1085, 28, 3, 107, 5, 108, [6, 34, 62, 90]]
  ];

  // GF(256) exp & log tables (primitive polynomial 0x11d)
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
      GF_EXP[i] = GF_EXP[i - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) {
      const next = new Uint8Array(poly.length + 1);
      const root = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], root);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const rem = new Uint8Array(ecLen);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      rem.copyWithin(0, 1);
      rem[ecLen - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < ecLen; j++) {
          rem[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return rem;
  }

  function encodeQRMatrix(text) {
    const utf8 = new TextEncoder().encode(String(text || ""));
    // Choose smallest version (1..12) that fits: ECI(12 bits) + Mode(4 bits) + Count(8 or 16 bits) + Data
    let ver = -1;
    const maxVer = VERSION_TABLE_L.length - 1;
    for (let v = 1; v <= maxVer; v++) {
      const info = VERSION_TABLE_L[v];
      const totalDataBytes = info[2] * info[3] + info[4] * info[5];
      const countBits = v <= 9 ? 8 : 16;
      const neededBits = 12 + 4 + countBits + utf8.length * 8;
      if (Math.ceil(neededBits / 8) <= totalDataBytes) {
        ver = v;
        break;
      }
    }

    // If text exceeds max version capacity (~850 UTF-8 bytes at V20-L), truncate cleanly at UTF-8 char boundary
    let payload = utf8;
    if (ver === -1) {
      ver = maxVer;
      let cut = 845;
      while (cut > 0 && (utf8[cut] & 0xc0) === 0x80) cut--;
      payload = utf8.slice(0, cut);
    }

    const [totalCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, align] = VERSION_TABLE_L[ver];
    const totalDataCodewords = g1Blocks * g1Data + g2Blocks * g2Data;

    // Bit buffer
    const bits = [];
    function pushBits(val, len) {
      for (let i = len - 1; i >= 0; i--) {
        bits.push((val >>> i) & 1);
      }
    }

    // ECI Mode (0111) + UTF-8 designator (26 = 00011010)
    pushBits(0b0111, 4);
    pushBits(26, 8);

    // Byte Mode (0100)
    pushBits(0b0100, 4);
    pushBits(payload.length, ver <= 9 ? 8 : 16);
    for (let i = 0; i < payload.length; i++) {
      pushBits(payload[i], 8);
    }

    // Terminator (up to 4 zeros)
    const maxDataBits = totalDataCodewords * 8;
    const term = Math.min(4, maxDataBits - bits.length);
    pushBits(0, term);

    // Byte boundary padding
    while (bits.length % 8 !== 0) bits.push(0);

    // Pad codewords 0xEC, 0x11
    const dataBytes = new Uint8Array(totalDataCodewords);
    for (let i = 0; i < bits.length / 8; i++) {
      let b = 0;
      for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k];
      dataBytes[i] = b;
    }
    let padToggle = true;
    for (let i = bits.length / 8; i < totalDataCodewords; i++) {
      dataBytes[i] = padToggle ? 0xec : 0x11;
      padToggle = !padToggle;
    }

    // Split into blocks & compute RS EC
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let b = 0; b < g1Blocks; b++) {
      const blk = dataBytes.subarray(offset, offset + g1Data);
      offset += g1Data;
      dataBlocks.push(blk);
      ecBlocks.push(rsEncode(blk, ecPerBlock));
    }
    for (let b = 0; b < g2Blocks; b++) {
      const blk = dataBytes.subarray(offset, offset + g2Data);
      offset += g2Data;
      dataBlocks.push(blk);
      ecBlocks.push(rsEncode(blk, ecPerBlock));
    }

    // Interleave data & EC codewords
    const finalCodewords = [];
    const maxBlockLen = Math.max(g1Data, g2Data);
    for (let i = 0; i < maxBlockLen; i++) {
      for (let b = 0; b < dataBlocks.length; b++) {
        if (i < dataBlocks[b].length) finalCodewords.push(dataBlocks[b][i]);
      }
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (let b = 0; b < ecBlocks.length; b++) {
        finalCodewords.push(ecBlocks[b][i]);
      }
    }

    // Build matrix
    const size = 17 + ver * 4;
    const modules = Array.from({ length: size }, () => new Uint8Array(size));
    const isFunction = Array.from({ length: size }, () => new Uint8Array(size));

    function setFunc(r, c, dark) {
      if (r < 0 || r >= size || c < 0 || c >= size) return;
      modules[r][c] = dark ? 1 : 0;
      isFunction[r][c] = 1;
    }

    // Finder patterns + separators
    function drawFinder(topR, leftC) {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = topR + dr;
          const c = leftC + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const onOuter = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const onInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          setFunc(r, c, inBox && (onOuter || onInner));
        }
      }
    }
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    // Alignment patterns
    for (let i = 0; i < align.length; i++) {
      for (let j = 0; j < align.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) {
          continue;
        }
        const cr = align[i];
        const cc = align[j];
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setFunc(cr + dr, cc + dc, dark);
          }
        }
      }
    }

    // Reserve Format info & Dark module
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        if (!isFunction[8][i]) setFunc(8, i, false);
        if (!isFunction[i][8]) setFunc(i, 8, false);
      }
    }
    for (let i = 0; i < 8; i++) {
      setFunc(8, size - 1 - i, false);
    }
    for (let i = 0; i < 7; i++) {
      setFunc(size - 1 - i, 8, false);
    }
    setFunc(size - 8, 8, true); // Dark module

    // Version info (for V >= 7)
    if (ver >= 7) {
      let rem = ver;
      for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      const vBits = (ver << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const bit = ((vBits >>> i) & 1) !== 0;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFunc(b, a, bit);
        setFunc(a, b, bit);
      }
    }

    // Place data bits in zigzag
    let bitIdx = 0;
    const totalBits = finalCodewords.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          const upward = ((right + 1) & 2) === 0;
          const r = upward ? size - 1 - vert : vert;
          if (!isFunction[r][c]) {
            let dark = false;
            if (bitIdx < totalBits) {
              dark = ((finalCodewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) !== 0;
              bitIdx++;
            }
            modules[r][c] = dark ? 1 : 0;
          }
        }
      }
    }

    // Apply Mask 0 ((r + c) % 2 === 0) - clean & standard
    const mask = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunction[r][c] && (r + c) % 2 === 0) {
          modules[r][c] ^= 1;
        }
      }
    }

    // Draw Format bits for EC Level L (01) + Mask 0 (000) -> data = 01000
    const formatData = (0b01 << 3) | mask;
    let fRem = formatData;
    for (let i = 0; i < 10; i++) fRem = (fRem << 1) ^ ((fRem >>> 9) * 0x537);
    const formatBits = ((formatData << 10) | fRem) ^ 0x5412;
    const fBit = (k) => ((formatBits >>> k) & 1) !== 0;

    // Top-left copy (LSB bit 0 at (0,8) -> MSB bit 14 at (8,0))
    for (let k = 0; k <= 5; k++) setFunc(k, 8, fBit(k));
    setFunc(7, 8, fBit(6));
    setFunc(8, 8, fBit(7));
    setFunc(8, 7, fBit(8));
    for (let k = 9; k <= 14; k++) setFunc(8, 14 - k, fBit(k));

    // Top-right & Bottom-left copy
    for (let k = 0; k <= 7; k++) setFunc(8, size - 1 - k, fBit(k));
    for (let k = 8; k <= 14; k++) setFunc(size - 15 + k, 8, fBit(k));
    setFunc(size - 8, 8, true);

    return { modules, size };
  }

  function drawQROnContext(ctx, text, x, y, boxSize, fgColor = "#0f172a", bgColor = "#ffffff") {
    const { modules, size } = encodeQRMatrix(text);
    const quiet = 3;
    const totalModules = size + quiet * 2;
    const cell = Math.max(1, Math.floor(boxSize / totalModules));
    const actualSize = cell * totalModules;
    const ox = x + Math.floor((boxSize - actualSize) / 2);
    const oy = y + Math.floor((boxSize - actualSize) / 2);

    ctx.fillStyle = bgColor;
    ctx.fillRect(ox, oy, actualSize, actualSize);

    ctx.fillStyle = fgColor;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (modules[r][c]) {
          ctx.fillRect(ox + (c + quiet) * cell, oy + (r + quiet) * cell, cell, cell);
        }
      }
    }
  }

  window.QRCodeEngine = {
    encodeQRMatrix,
    drawQROnContext
  };
})();
