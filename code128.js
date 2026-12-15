/**
 * Single Vehicle / Shipment Master Barcode & QR Engine (Code 128B + ISO QR Code)
 * 1 Vehicle = 1 Unified Barcode encoding Construction Project/Note, Vehicle,
 * Total Items, Total Quantity, and the Vehicle's Item & Quantity Manifest!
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
  if (!str) return "XE-01";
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
  return clean.trim() || "XE-01";
}

function compactAsciiSlug(str, maxLen = 22) {
  return sanitizeCode128Text(str)
    .replace(/\s+/g, "-")
    .replace(/[^A-Za-z0-9._/-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, maxLen) || "XE";
}

function getVehicleBarcodeFilename(shipment) {
  const rawVeh = (shipment && (shipment.vehicle || shipment.code)) || "Xe-01";
  return `barcode_xe_${compactAsciiSlug(rawVeh, 28)}.png`;
}

/**
 * Build the unified payload for the entire Vehicle (1 Vehicle = 1 Barcode)
 * Stores Project/Note, Vehicle, Total Items/Qty, and Item + Quantity list!
 */
function buildVehicleBarcodePayloads(shipment, design) {
  const cfg = Object.assign({
    barcodeType: "hybrid",            // hybrid (Code 128 + QR) | code128 | qrcode
    payloadFormat: "vehicle_summary", // vehicle_summary | vehicle_short | vehicle_code_only
    qrDataStyle: "lines"              // lines | pipe | json
  }, (shipment && shipment.labelDesign) || design || {});

  const ship = shipment || {};
  const items = ship.items || [];
  const itemCount = items.length;
  const totalQty = items.reduce((acc, it) => {
    const q = (it.actualQty !== undefined && it.actualQty !== "") ? Number(it.actualQty) : (Number(it.qty) || 0);
    return acc + (Number.isFinite(q) ? q : 0);
  }, 0);

  const projText = String(ship.project || "").trim();
  const noteText = String(ship.shipmentNote || "").trim();
  const groupVi = projText || noteText || "Xuất lẻ";
  const groupTypeVi = projText ? "Công trình" : "Ghi chú";

  const groupSlug = compactAsciiSlug(groupVi, 18);
  const vehVi = String(ship.vehicle || ship.code || "Xe 01").trim();
  const vehSlug = compactAsciiSlug(vehVi, 16);
  const dateStr = ship.date || new Date().toISOString().slice(0, 10);

  // 1. 1D Code 128 Payload (Compact single-scan summary of the vehicle)
  let code128Payload = "";
  if (cfg.payloadFormat === "vehicle_code_only") {
    code128Payload = `${vehSlug}-${compactAsciiSlug(ship.code || "K01", 10)}`;
  } else if (cfg.payloadFormat === "vehicle_short") {
    code128Payload = `${groupSlug}|${vehSlug}|${itemCount}VT|SL:${totalQty}`;
  } else {
    // Default: Date | Project/Note | Vehicle | ItemCount | TotalQty
    code128Payload = `${dateStr}|${groupSlug}|${vehSlug}|${itemCount}VT|SL:${totalQty}`;
  }

  // 2. 2D QR Payload (Full UTF-8 Vietnamese Vehicle Info + Item & Quantity List!)
  const encoder = new TextEncoder();
  let qrPayload = "";

  if (cfg.qrDataStyle === "json") {
    const baseObj = {
      ngay: dateStr,
      phan_loai: groupVi,
      xe: vehVi,
      kien: ship.code || "",
      tong_muc: itemCount,
      tong_sl: totalQty,
      vat_tu: []
    };
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const act = (it.actualQty !== undefined && it.actualQty !== "") ? it.actualQty : it.qty;
      const entry = { m: it.folderId, t: it.name, sl: `${act} ${it.unit || "cái"}` };
      baseObj.vat_tu.push(entry);
      if (encoder.encode(JSON.stringify(baseObj)).length > 780) {
        baseObj.vat_tu.pop();
        baseObj.con_lai = `+${items.length - i} mục`;
        break;
      }
    }
    qrPayload = JSON.stringify(baseObj);
  } else if (cfg.qrDataStyle === "pipe") {
    const parts = [`${dateStr}|${groupVi}|${vehVi}|${itemCount}VT|TONG:${totalQty}`];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const act = (it.actualQty !== undefined && it.actualQty !== "") ? it.actualQty : it.qty;
      const seg = `${parseInt(it.folderId, 10) || (i + 1)}.${it.name}:${act}${it.unit || ""}`;
      if (encoder.encode(parts.join("|") + "|" + seg).length > 790) {
        parts.push(`+${items.length - i}VT`);
        break;
      }
      parts.push(seg);
    }
    qrPayload = parts.join("|");
  } else {
    // Default human-readable Vietnamese manifest when scanned by phone/Zalo!
    const headerLines = [
      `🚚 XE: ${vehVi}${ship.code ? " (" + ship.code + ")" : ""}`,
      `📅 Ngày: ${dateStr}`,
      `${projText ? "🏗️ Công trình" : "📝 Ghi chú"}: ${groupVi}`,
      `📦 Tổng: ${itemCount} danh mục | Tổng SL: ${totalQty}`
    ];
    if (ship.driveShipmentFolderUrl) {
      headerLines.push(`📁 Ảnh Drive: ${ship.driveShipmentFolderUrl}`);
    }
    if (items.length > 0) {
      headerLines.push(`--- VẬT TƯ & SỐ LƯỢNG ---`);
    }

    let bodyLines = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const act = (it.actualQty !== undefined && it.actualQty !== "") ? it.actualQty : it.qty;
      const idxLabel = String(i + 1).padStart(2, "0");
      const line = `${idxLabel}. ${it.name}: ${act} ${it.unit || "cái"}`;
      const testStr = headerLines.concat(bodyLines, [line]).join("\n");
      if (encoder.encode(testStr).length > 780) {
        bodyLines.push(`... (+${items.length - i} vật tư khác trong hồ sơ xe)`);
        break;
      }
      bodyLines.push(line);
    }
    qrPayload = headerLines.concat(bodyLines).join("\n");
  }

  return { code128Payload, qrPayload, itemCount, totalQty, groupTypeVi, groupVi, vehVi, dateStr };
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
 * Render the Single Master Barcode Image for the entire Vehicle
 */
function renderVehicleBarcodeCard(canvas, shipment, designOverride) {
  const ship = shipment || {};
  const cfg = Object.assign({
    barcodeType: "hybrid",
    payloadFormat: "vehicle_summary",
    qrDataStyle: "lines",
    showInfoText: true,
    bgColor: "#ffffff",
    fgColor: "#0f172a"
  }, ship.labelDesign || {}, designOverride || {});

  const info = buildVehicleBarcodePayloads(ship, cfg);

  let W = 820;
  let H = 400;
  if (cfg.barcodeType === "code128" && !cfg.showInfoText) {
    W = 760;
    H = 210;
  } else if (cfg.barcodeType === "qrcode") {
    W = 720;
    H = 360;
  }

  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;

  // Background & Border
  ctx.fillStyle = cfg.bgColor;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#0f172a";
  ctx.lineWidth = 3;
  ctx.strokeRect(6, 6, W - 12, H - 12);

  // Minimal 1D bars only
  if (cfg.barcodeType === "code128" && !cfg.showInfoText) {
    const { bits, text } = encodeCode128B(info.code128Payload);
    drawBars(ctx, bits, 26, 26, W - 52, 122, cfg.fgColor);
    ctx.fillStyle = cfg.fgColor;
    ctx.font = '700 16px Consolas, "Courier New", monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(truncateText(ctx, text, W - 44), W / 2, 160);
    return canvas;
  }

  // Top Header Strip
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(6, 6, W - 12, 46);

  ctx.fillStyle = "#ffffff";
  ctx.font = '800 15.5px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("🚚 MÃ VẠCH TỔNG HỢP CHUYẾN XE XUẤT HÀNG", 20, 29);

  ctx.fillStyle = "#fde047";
  ctx.font = '800 15px Consolas, "Courier New", monospace';
  ctx.textAlign = "right";
  ctx.fillText(`📅 ${info.dateStr}`, W - 20, 29);

  // QR-Only Layout
  if (cfg.barcodeType === "qrcode") {
    const qrBox = 268;
    if (window.QRCodeEngine) {
      window.QRCodeEngine.drawQROnContext(ctx, info.qrPayload, 20, 66, qrBox, cfg.fgColor, "#ffffff");
    }
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(18, 64, qrBox + 4, qrBox + 4);

    const tx = 306;
    const maxW = W - tx - 22;
    let ty = 70;

    ctx.fillStyle = "#0369a1";
    ctx.font = '800 14px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(truncateText(ctx, `${info.groupTypeVi.toUpperCase()}:`, maxW), tx, ty);
    ty += 20;

    ctx.fillStyle = "#0f172a";
    ctx.font = '800 20px "Segoe UI", Arial, sans-serif';
    ctx.fillText(truncateText(ctx, info.groupVi, maxW), tx, ty);
    ty += 32;

    ctx.fillStyle = "#334155";
    ctx.font = '700 16px "Segoe UI", Arial, sans-serif';
    ctx.fillText(truncateText(ctx, `Xe: ${info.vehVi}${ship.code ? " • " + ship.code : ""}`, maxW), tx, ty);
    ty += 30;

    // Summary Box
    ctx.fillStyle = "#f0fdf4";
    ctx.strokeStyle = "#16a34a";
    ctx.lineWidth = 2;
    ctx.fillRect(tx, ty, maxW, 46);
    ctx.strokeRect(tx, ty, maxW, 46);

    ctx.fillStyle = "#15803d";
    ctx.font = '800 16.5px "Segoe UI", Arial, sans-serif';
    ctx.textBaseline = "middle";
    ctx.fillText(truncateText(ctx, `${info.itemCount} DANH MỤC VT  |  TỔNG SL: ${info.totalQty}`, maxW - 20), tx + 12, ty + 23);
    ty += 58;

    // Preview top items
    ctx.textBaseline = "top";
    ctx.fillStyle = "#475569";
    ctx.font = '600 12.5px "Segoe UI", Arial, sans-serif';
    const previewItems = (ship.items || []).slice(0, 4);
    previewItems.forEach((it, idx) => {
      const act = (it.actualQty !== undefined && it.actualQty !== "") ? it.actualQty : it.qty;
      ctx.fillText(truncateText(ctx, `• ${it.name}: ${act} ${it.unit || "cái"}`, maxW), tx, ty + idx * 18);
    });
    if ((ship.items || []).length > 4) {
      ctx.fillStyle = "#0284c7";
      ctx.fillText(`... và ${(ship.items || []).length - 4} vật tư khác (Quét QR xem đủ)`, tx, ty + 4 * 18);
    }
    return canvas;
  }

  // Hybrid (Code 128 + QR) OR Code 128 Full Card
  const isHybrid = cfg.barcodeType === "hybrid" && !!window.QRCodeEngine;
  const leftAreaW = isHybrid ? W - 294 : W - 44;

  let cy = 64;
  ctx.fillStyle = "#0f172a";
  ctx.font = '800 20px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(truncateText(ctx, `${info.groupTypeVi}: ${info.groupVi}`, leftAreaW), 22, cy);
  cy += 29;

  ctx.fillStyle = "#334155";
  ctx.font = '700 15px "Segoe UI", Arial, sans-serif';
  const staffPart = ship.staff ? `   |   NV xuất: ${ship.staff}` : "";
  ctx.fillText(truncateText(ctx, `Chuyến xe: ${info.vehVi}${ship.code ? " (" + ship.code + ")" : ""}${staffPart}`, leftAreaW), 22, cy);
  cy += 27;

  // Highlighted Totals Pill
  ctx.fillStyle = "#dcfce7";
  ctx.fillRect(22, cy, leftAreaW, 36);
  ctx.strokeStyle = "#16a34a";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(22, cy, leftAreaW, 36);

  ctx.fillStyle = "#166534";
  ctx.font = '800 15.5px "Segoe UI", Arial, sans-serif';
  ctx.textBaseline = "middle";
  ctx.fillText(truncateText(ctx, `📦 TỔNG CẢ XE: ${info.itemCount} DANH MỤC VẬT TƯ   •   TỔNG SỐ LƯỢNG: ${info.totalQty}`, leftAreaW - 20), 32, cy + 18);
  cy += 46;

  // Brief preview of first 2 items if present
  ctx.textBaseline = "top";
  if (ship.items && ship.items.length > 0) {
    ctx.fillStyle = "#475569";
    ctx.font = '600 12.5px "Segoe UI", Arial, sans-serif';
    const topStr = ship.items.slice(0, 3).map((it) => {
      const act = (it.actualQty !== undefined && it.actualQty !== "") ? it.actualQty : it.qty;
      return `${it.name} (${act} ${it.unit || "cái"})`;
    }).join("  •  ") + (ship.items.length > 3 ? `  •  +${ship.items.length - 3} mục...` : "");
    ctx.fillText(truncateText(ctx, `Vật tư: ${topStr}`, leftAreaW), 22, cy);
    cy += 22;
  } else {
    cy += 8;
  }

  // 1D Code 128 Bars for Vehicle
  const { bits, text: c128Text } = encodeCode128B(info.code128Payload);
  const barH = Math.max(96, H - cy - 42);
  drawBars(ctx, bits, 22, cy, leftAreaW, barH, cfg.fgColor);
  cy += barH + 6;

  ctx.fillStyle = cfg.fgColor;
  ctx.font = '700 13.5px Consolas, "Courier New", monospace';
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText(truncateText(ctx, c128Text, leftAreaW), 22 + leftAreaW / 2, cy);

  // Right-side 2D QR Code storing the Vehicle's Item & Quantity Manifest!
  if (isHybrid) {
    const divX = W - 266;
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(divX, 60);
    ctx.lineTo(divX, H - 16);
    ctx.stroke();

    const qrSize = 242;
    const qrX = divX + Math.floor((260 - qrSize) / 2);
    const qrY = 64;
    window.QRCodeEngine.drawQROnContext(ctx, info.qrPayload, qrX, qrY, qrSize, cfg.fgColor, "#ffffff");

    ctx.fillStyle = "#0f172a";
    ctx.font = '800 12px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText("QR DANH SÁCH VẬT TƯ & SL", divX + 130, qrY + qrSize + 6);
    ctx.fillStyle = "#475569";
    ctx.font = '600 11px "Segoe UI", Arial, sans-serif';
    ctx.fillText("(1 Mã duy nhất cho cả chuyến xe)", divX + 130, qrY + qrSize + 22);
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

function renderShipmentMasterBarcodeDataURL(shipment, designOverride) {
  const canvas = document.createElement("canvas");
  renderVehicleBarcodeCard(canvas, shipment, designOverride);
  return canvas.toDataURL("image/png");
}

function renderShipmentMasterBarcodeBlob(shipment, designOverride) {
  return new Promise((resolve) => {
    const canvas = document.createElement("canvas");
    renderVehicleBarcodeCard(canvas, shipment, designOverride);
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}

// Backward-compatible aliases routed cleanly to the single vehicle barcode!
window.BarcodeEngine = {
  sanitizeCode128Text,
  getVehicleBarcodeFilename,
  buildVehicleBarcodePayloads,
  buildBarcodePayloads: function (_item, shipment, design) {
    return buildVehicleBarcodePayloads(shipment, design);
  },
  encodeCode128B,
  renderVehicleBarcodeCard,
  renderBarcodeLabel: function (canvas, _item, shipment, design) {
    return renderVehicleBarcodeCard(canvas, shipment, design);
  },
  renderShipmentMasterBarcodeDataURL,
  renderShipmentMasterBarcodeBlob,
  renderBarcodeToDataURL: function (_item, shipment, design) {
    return renderShipmentMasterBarcodeDataURL(shipment, design);
  },
  renderBarcodeToBlob: function (_item, shipment, design) {
    return renderShipmentMasterBarcodeBlob(shipment, design);
  }
};
