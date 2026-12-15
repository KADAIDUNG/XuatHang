/**
 * Barcode & QR Payload + Image Renderer (Code 128B + ISO QR Code)
 * Encodes Item Information & Quantity directly inside the barcode!
 * 100% Pure JavaScript - Offline Capable
 */

const CODE128_PATTERNS = [
  "212222","222122","222221","121223","121322","131222","122213","122312","132212","221213",
  "221312","231212","112232","122132","122231","113222","123122","123221","223211","221132",
  "221231","213212","223112","312131","311222","321122","321221","312212","322112","322211",
  "212123","212321","232121","111323","131123","131321","112313","132113","132311","211313",
  "231113","231311","112133","112331","132131","113123","113321","133121","313121","211331",
  "231131","213113","213311","213131","311123","311321","331121","312113","312311","332111",
  "314111","221411","431111","111224","111422","121124","121421","141122","141221","112214",
  "112412","122114","122411","142112","142211","241211","221114","413111","241112","134111",
  "111242","121142","121241","114212","124112","124211","411212","421112","421211","212141",
  "214121","412121","111143","111341","131141","114113","114311","411113","411311","113141",
  "114131","311141","411131","211412","211214","211232","2331112"
];

function sanitizeCode128Text(str) {
  if (!str) return "0001";
  const normalized = String(str)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
  let clean = "";
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    if (code >= 32 && code <= 126) {
      clean += normalized[i];
    }
  }
  return clean.trim() || "0001";
}

function compactAsciiSlug(str, maxLen = 20) {
  return sanitizeCode128Text(str)
    .replace(/\s+/g, "-")
    .replace(/[^A-Za-z0-9._/-]/g, "")
    .slice(0, maxLen);
}

/**
 * Build actual encoded data strings stored INSIDE the barcode (1D Code 128 & 2D QR)
 */
function buildBarcodePayloads(item, shipment, design) {
  const cfg = Object.assign({
    barcodeType: "hybrid",        // hybrid (Code128 + QR) | code128 | qrcode
    payloadFormat: "code_name_qty", // code_name_qty | code_qty | full_1d | code_only
    qrDataStyle: "lines"          // lines (Vietnamese readable) | json | pipe
  }, design || {});

  const folderId = item.folderId || "0001";
  const code = sanitizeCode128Text(item.code || folderId);
  const actualQty = (item.actualQty !== undefined && item.actualQty !== "") ? item.actualQty : (item.qty ?? 1);
  const unitAscii = compactAsciiSlug(item.unit || "cai", 8);
  const nameAscii = compactAsciiSlug(item.name || `VT-${folderId}`, 22);
  const shipCodeAscii = compactAsciiSlug((shipment && shipment.code) || "KH", 14);

  // 1. 1D Code 128 Payload (encodes item & quantity cleanly in ASCII)
  let code128Payload = "";
  if (cfg.payloadFormat === "code_only") {
    code128Payload = code;
  } else if (cfg.payloadFormat === "code_qty") {
    code128Payload = `${code}|SL:${actualQty}-${unitAscii}`;
  } else if (cfg.payloadFormat === "full_1d") {
    code128Payload = `${shipCodeAscii}|${folderId}|${code}|${nameAscii}|SL:${actualQty}`;
  } else {
    // Default: code_name_qty -> e.g. VT-0001|Bu-long-M10|SL:50-con
    code128Payload = `${code}|${nameAscii}|SL:${actualQty}-${unitAscii}`;
  }

  // 2. 2D QR Payload (encodes full UTF-8 Vietnamese item details & quantity)
  const unitVi = item.unit || "cái";
  const nameVi = item.name || `Vật tư ${folderId}`;
  let qrPayload = "";
  if (cfg.qrDataStyle === "json") {
    qrPayload = JSON.stringify({
      kien: (shipment && shipment.code) || "",
      folder: folderId,
      ma: item.code || folderId,
      ten: nameVi,
      quy_cach: item.spec || "",
      so_luong: Number(actualQty),
      dvt: unitVi
    });
  } else if (cfg.qrDataStyle === "pipe") {
    qrPayload = `${(shipment && shipment.code) || "KH"}|${folderId}|${item.code || folderId}|${nameVi}|${item.spec || "-"}|SL:${actualQty} ${unitVi}`;
  } else {
    const lines = [
      `Kiện: ${(shipment && shipment.code) || "—"}`,
      `Folder: ${folderId}`,
      `Mã VT: ${item.code || folderId}`,
      `Tên: ${nameVi}`
    ];
    if (item.spec && item.spec.trim()) lines.push(`Quy cách: ${item.spec.trim()}`);
    lines.push(`Số lượng: ${actualQty} ${unitVi}`);
    if (shipment && shipment.date) lines.push(`Ngày: ${shipment.date}`);
    if (item.note && item.note.trim()) lines.push(`Ghi chú: ${item.note.trim()}`);
    qrPayload = lines.join("\n");
  }

  return { code128Payload, qrPayload };
}

function encodeCode128B(rawText) {
  const text = sanitizeCode128Text(rawText);
  const START_B = 104;
  const STOP = 106;

  const codes = [START_B];
  let checksum = START_B;

  for (let i = 0; i < text.length; i++) {
    const value = text.charCodeAt(i) - 32;
    codes.push(value);
    checksum += value * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(STOP);

  let bits = "0000000000";
  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code];
    let isBar = true;
    for (let j = 0; j < pattern.length; j++) {
      const width = parseInt(pattern[j], 10);
      bits += (isBar ? "1" : "0").repeat(width);
      isBar = !isBar;
    }
  }
  bits += "0000000000";
  return { bits, text };
}

/**
 * Render digital barcode card PNG for saving inside item folder (0001/barcode_0001.png)
 */
function renderBarcodeLabel(canvas, item, shipment, design) {
  const cfg = Object.assign({
    barcodeType: "hybrid",          // hybrid | code128 | qrcode
    payloadFormat: "code_name_qty", // code_name_qty | code_qty | full_1d | code_only
    qrDataStyle: "lines",           // lines | pipe | json
    showInfoText: true,             // Show human-readable item summary on image
    bgColor: "#ffffff",
    fgColor: "#0f172a"
  }, design || {});

  const { code128Payload, qrPayload } = buildBarcodePayloads(item, shipment, cfg);
  const actualQty = (item.actualQty !== undefined && item.actualQty !== "") ? item.actualQty : (item.qty ?? 1);
  const unit = item.unit || "cái";
  const folderId = item.folderId || "0001";
  const shipTitle = shipment ? `${shipment.code}${shipment.customer ? " • " + shipment.customer : ""}` : "KIỆN XUẤT HÀNG";

  // Canvas dimensions optimized for crisp digital viewing & scanning
  let W = 740;
  let H = 360;
  if (cfg.barcodeType === "code128" && !cfg.showInfoText) {
    W = 740;
    H = 210;
  } else if (cfg.barcodeType === "qrcode") {
    W = 640;
    H = 320;
  }

  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;

  // White background + clean border
  ctx.fillStyle = cfg.bgColor;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 3;
  ctx.strokeRect(6, 6, W - 12, H - 12);

  // CASE 1: Pure 1D Code 128 minimal image
  if (cfg.barcodeType === "code128" && !cfg.showInfoText) {
    const { bits, text } = encodeCode128B(code128Payload);
    drawBars(ctx, bits, 26, 26, W - 52, 122, cfg.fgColor);
    ctx.fillStyle = cfg.fgColor;
    ctx.font = '700 17px Consolas, "Courier New", monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(truncateText(ctx, text, W - 44), W / 2, 160);
    return canvas;
  }

  // Top Header Strip
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(6, 6, W - 12, 44);

  ctx.fillStyle = "#ffffff";
  ctx.font = '700 15px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(truncateText(ctx, `📦 ${shipTitle}`, W - 180), 20, 28);

  // Folder Badge on Top Right
  ctx.fillStyle = "#38bdf8";
  ctx.font = '800 16px Consolas, "Courier New", monospace';
  ctx.textAlign = "right";
  ctx.fillText(`FOLDER #${folderId}`, W - 20, 28);

  // CASE 2: QR Code Only + Info Card
  if (cfg.barcodeType === "qrcode") {
    const qrBox = 232;
    if (window.QRCodeEngine) {
      window.QRCodeEngine.drawQROnContext(ctx, qrPayload, 22, 66, qrBox, cfg.fgColor, "#ffffff");
    }
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(20, 64, qrBox + 4, qrBox + 4);

    const tx = 276;
    const maxW = W - tx - 22;
    let ty = 74;

    ctx.fillStyle = "#0f172a";
    ctx.font = '800 20px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(truncateText(ctx, item.name || `Vật tư ${folderId}`, maxW), tx, ty);
    ty += 32;

    ctx.fillStyle = "#334155";
    ctx.font = '700 15px Consolas, "Courier New", monospace';
    ctx.fillText(truncateText(ctx, `Mã VT: ${item.code || folderId}`, maxW), tx, ty);
    ty += 26;

    if (item.spec && item.spec.trim()) {
      ctx.font = '600 14.5px "Segoe UI", Arial, sans-serif';
      ctx.fillText(truncateText(ctx, `Quy cách: ${item.spec.trim()}`, maxW), tx, ty);
      ty += 25;
    }

    // Highlighted Quantity Box
    ty += 6;
    ctx.fillStyle = "#f0fdf4";
    ctx.strokeStyle = "#16a34a";
    ctx.lineWidth = 2;
    ctx.fillRect(tx, ty, Math.min(270, maxW), 44);
    ctx.strokeRect(tx, ty, Math.min(270, maxW), 44);

    ctx.fillStyle = "#15803d";
    ctx.font = '800 19px "Segoe UI", Arial, sans-serif';
    ctx.textBaseline = "middle";
    ctx.fillText(`SỐ LƯỢNG: ${actualQty} ${unit}`, tx + 14, ty + 22);
    ty += 58;

    ctx.fillStyle = "#64748b";
    ctx.font = '600 13px "Segoe UI", Arial, sans-serif';
    ctx.textBaseline = "top";
    ctx.fillText(`Ngày xuất: ${(shipment && shipment.date) || new Date().toISOString().slice(0, 10)}`, tx, ty);
    if (item.note && item.note.trim()) {
      ctx.fillText(truncateText(ctx, `Ghi chú: ${item.note.trim()}`, maxW), tx, ty + 20);
    }
    return canvas;
  }

  // CASE 3: Code 128 Full Card OR Hybrid (Code 128 + QR Code)
  const isHybrid = cfg.barcodeType === "hybrid" && !!window.QRCodeEngine;
  const leftAreaW = isHybrid ? W - 238 : W - 44;

  let cy = 66;
  ctx.fillStyle = "#0f172a";
  ctx.font = '800 20px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(truncateText(ctx, item.name || `Vật tư ${folderId}`, leftAreaW), 22, cy);
  cy += 30;

  // Code + Spec row
  ctx.fillStyle = "#334155";
  ctx.font = '600 14.5px "Segoe UI", Arial, sans-serif';
  const subInfo = `Mã: ${item.code || folderId}` + (item.spec ? `   |   Quy cách: ${item.spec}` : "");
  ctx.fillText(truncateText(ctx, subInfo, leftAreaW), 22, cy);
  cy += 26;

  // Quantity pill + Date
  ctx.fillStyle = "#dcfce7";
  ctx.fillRect(22, cy, 220, 34);
  ctx.strokeStyle = "#16a34a";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(22, cy, 220, 34);

  ctx.fillStyle = "#166534";
  ctx.font = '800 16px "Segoe UI", Arial, sans-serif';
  ctx.textBaseline = "middle";
  ctx.fillText(truncateText(ctx, `SL XUẤT: ${actualQty} ${unit}`, 200), 32, cy + 17);

  ctx.fillStyle = "#475569";
  ctx.font = '600 13.5px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`Ngày: ${(shipment && shipment.date) || ""}`, 254, cy + 17);
  cy += 48;

  // 1D Code 128 Bars (encoding Item & Quantity!)
  const { bits, text: c128Text } = encodeCode128B(code128Payload);
  const barH = 114;
  drawBars(ctx, bits, 22, cy, leftAreaW, barH, cfg.fgColor);
  cy += barH + 8;

  // Human-readable encoded 1D payload beneath bars
  ctx.fillStyle = cfg.fgColor;
  ctx.font = '700 14.5px Consolas, "Courier New", monospace';
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText(truncateText(ctx, c128Text, leftAreaW), 22 + leftAreaW / 2, cy);

  // Right-side 2D QR Code in Hybrid mode
  if (isHybrid) {
    const divX = W - 210;
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(divX, 60);
    ctx.lineTo(divX, H - 18);
    ctx.stroke();

    const qrSize = 178;
    const qrX = divX + Math.floor((204 - qrSize) / 2);
    const qrY = 72;
    window.QRCodeEngine.drawQROnContext(ctx, qrPayload, qrX, qrY, qrSize, cfg.fgColor, "#ffffff");

    ctx.fillStyle = "#475569";
    ctx.font = '700 11.5px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText("QR CHI TIẾT VẬT TƯ & SL", divX + 102, qrY + qrSize + 10);
    ctx.font = '400 11px "Segoe UI", Arial, sans-serif';
    ctx.fillText("(Quét xem đầy đủ tiếng Việt)", divX + 102, qrY + qrSize + 26);
  }

  return canvas;
}

function drawBars(ctx, bits, x, y, maxW, h, color) {
  const totalModules = bits.length;
  const moduleW = maxW / totalModules;
  ctx.fillStyle = color;

  let i = 0;
  while (i < totalModules) {
    if (bits[i] === "1") {
      let run = 1;
      while (i + run < totalModules && bits[i + run] === "1") {
        run++;
      }
      const bx = Math.floor(x + i * moduleW);
      const bw = Math.max(1, Math.ceil((i + run) * moduleW) - Math.floor(i * moduleW));
      ctx.fillRect(bx, y, bw, h);
      i += run;
    } else {
      i++;
    }
  }
}

function truncateText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let str = text;
  while (str.length > 1 && ctx.measureText(str + "...").width > maxWidth) {
    str = str.slice(0, -1);
  }
  return str + "...";
}

function renderBarcodeToBlob(item, shipment, design) {
  return new Promise((resolve) => {
    const canvas = document.createElement("canvas");
    renderBarcodeLabel(canvas, item, shipment, design);
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}

function renderBarcodeToDataURL(item, shipment, design) {
  const canvas = document.createElement("canvas");
  renderBarcodeLabel(canvas, item, shipment, design);
  return canvas.toDataURL("image/png");
}

function renderShipmentMasterBarcodeDataURL(shipment) {
  const canvas = document.createElement("canvas");
  const W = 740;
  const H = 340;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#0f172a";
  ctx.lineWidth = 3;
  ctx.strokeRect(6, 6, W - 12, H - 12);

  // Header
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(6, 6, W - 12, 46);
  ctx.fillStyle = "#ffffff";
  ctx.font = '800 16px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const batchTxt = shipment.batchGroup ? ` [${shipment.batchGroup}]` : "";
  ctx.fillText(truncateText(ctx, `📦 MÃ VẠCH TỔNG KIỆN HÀNG${batchTxt}`, W - 180), 20, 29);

  ctx.fillStyle = "#38bdf8";
  ctx.font = '800 16px Consolas, monospace';
  ctx.textAlign = "right";
  ctx.fillText(shipment.code || "KIEN-001", W - 20, 29);

  const items = shipment.items || [];
  const itemCount = items.length;
  const totalQty = items.reduce((acc, it) => {
    const q = (it.actualQty !== undefined && it.actualQty !== "") ? Number(it.actualQty) : (Number(it.qty) || 0);
    return acc + (Number.isFinite(q) ? q : 0);
  }, 0);

  const c128Payload = `${compactAsciiSlug(shipment.code || "KIEN", 18)}|DM:${itemCount}|TONG-SL:${totalQty}`;
  const qrPayload = [
    `Kiện hàng: ${shipment.code || ""}`,
    shipment.batchGroup ? `Đợt/Lô xuất: ${shipment.batchGroup}` : null,
    shipment.customer ? `Khách/Dự án: ${shipment.customer}` : null,
    `Số danh mục VT: ${itemCount} mục`,
    `Tổng số lượng: ${totalQty}`,
    `Ngày xuất: ${shipment.date || ""}`
  ].filter(Boolean).join("\n");

  const leftW = W - 236;
  ctx.fillStyle = "#0f172a";
  ctx.font = '800 22px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(truncateText(ctx, `Kiện: ${shipment.code || "KIEN-001"}`, leftW), 22, 66);

  ctx.fillStyle = "#334155";
  ctx.font = '600 14.5px "Segoe UI", Arial, sans-serif';
  ctx.fillText(truncateText(ctx, `Khách/Dự án: ${shipment.customer || "—"}   |   Ngày: ${shipment.date || ""}`, leftW), 22, 98);

  ctx.fillStyle = "#e0f2fe";
  ctx.fillRect(22, 124, leftW, 36);
  ctx.strokeStyle = "#0284c7";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(22, 124, leftW, 36);
  ctx.fillStyle = "#0369a1";
  ctx.font = '800 15.5px "Segoe UI", Arial, sans-serif';
  ctx.textBaseline = "middle";
  ctx.fillText(`TỔNG DANH MỤC: ${itemCount} VẬT TƯ   |   TỔNG SL: ${totalQty}`, 32, 142);

  const { bits, text } = encodeCode128B(c128Payload);
  drawBars(ctx, bits, 22, 174, leftW, 110, "#0f172a");
  ctx.fillStyle = "#0f172a";
  ctx.font = '700 14.5px Consolas, monospace';
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText(truncateText(ctx, text, leftW), 22 + leftW / 2, 292);

  if (window.QRCodeEngine) {
    const divX = W - 208;
    ctx.strokeStyle = "#e2e8f0";
    ctx.beginPath();
    ctx.moveTo(divX, 60);
    ctx.lineTo(divX, H - 18);
    ctx.stroke();
    window.QRCodeEngine.drawQROnContext(ctx, qrPayload, divX + 14, 72, 176, "#0f172a", "#ffffff");
    ctx.fillStyle = "#475569";
    ctx.font = '700 11.5px "Segoe UI", Arial, sans-serif';
    ctx.fillText("QR TỔNG KIỆN HÀNG", divX + 102, 258);
  }

  return canvas.toDataURL("image/png");
}

window.BarcodeEngine = {
  sanitizeCode128Text,
  buildBarcodePayloads,
  encodeCode128B,
  renderBarcodeLabel,
  renderBarcodeToBlob,
  renderBarcodeToDataURL,
  renderShipmentMasterBarcodeDataURL
};
