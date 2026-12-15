/**
 * Folder Synchronization (File System Access API), ZIP Packaging,
 * CSV Packing List & Printable Handover Report (BIEN_BAN_BAN_GIAO.html)
 */

(function () {
  function sanitizeWinName(str, fallback = "unk") {
    if (!str) return fallback;
    return String(str)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "-")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "")
      .slice(0, 48) || fallback;
  }

  /**
   * Build standardized multi-level folder chain:
   * Level 1: Date (e.g., "2026-12-15")
   * Level 2: Construction Project / Site (e.g., "Cong-Trinh-S2", "Cong-Trinh-Hung-Vuong")
   * Level 3: Vehicle & Crate (e.g., "Xe-S2_Kien-01", "Xe-Hung-Vuong_Kien-01")
   */
  /**
   * Resolve primary display label & folder name:
   * - If Construction Project exists -> use Project
   * - If NO Construction Project -> use Shipment Note ("Ghi chú")
   */
  function getProjectOrNoteDisplay(shipment) {
    const proj = String((shipment && shipment.project !== undefined ? shipment.project : (shipment && shipment.customer)) || "").trim();
    if (proj) {
      return { hasProject: true, label: proj, prefixIcon: "🏗️", folderSlug: sanitizeWinName(proj, "Cong-Trinh") };
    }
    const note = String((shipment && shipment.shipmentNote) || "").trim();
    if (note) {
      return { hasProject: false, label: note, prefixIcon: "📝", folderSlug: "Ghi-chu_" + sanitizeWinName(note, "Xuat-Le") };
    }
    return { hasProject: false, label: "Xuất lẻ (Chưa ghi chú)", prefixIcon: "📝", folderSlug: "Ghi-chu_Xuat-Le" };
  }

  function getShipmentFolderChain(shipment) {
    const dateStr = sanitizeWinName((shipment && shipment.date) || new Date().toISOString().slice(0, 10), "HOM-NAY");
    const groupInfo = getProjectOrNoteDisplay(shipment);

    const rawVehicle = (shipment && shipment.vehicle ? shipment.vehicle : "").trim();
    const rawCode = (shipment && shipment.code ? shipment.code : "Kien-01").trim();

    let crateStr = "";
    if (rawVehicle && rawCode && !rawCode.toLowerCase().includes(rawVehicle.toLowerCase())) {
      crateStr = sanitizeWinName(`${rawVehicle}_${rawCode}`, "Xe_Kien-01");
    } else {
      crateStr = sanitizeWinName(rawVehicle || rawCode, "Kien-01");
    }

    return [dateStr, groupInfo.folderSlug, crateStr];
  }

  function getBatchFolderName(shipment) {
    const chain = getShipmentFolderChain(shipment);
    return chain.slice(0, -1).join("/");
  }

  function getShipmentRootName(shipment) {
    const chain = getShipmentFolderChain(shipment);
    return chain[chain.length - 1];
  }

  function getShipmentFullRelativePath(shipment) {
    return getShipmentFolderChain(shipment).join("/");
  }

  async function resolveShipmentDirHandle(baseDirHandle, shipment) {
    const chain = getShipmentFolderChain(shipment);
    let currentDir = baseDirHandle;
    for (let i = 0; i < chain.length; i++) {
      currentDir = await currentDir.getDirectoryHandle(chain[i], { create: true });
    }
    return currentDir;
  }

  function buildMultiShipmentsSummaryCSV(shipments) {
    const headers = [
      "STT",
      "Ngày xuất",
      "Công trình",
      "Chuyến xe",
      "Mã kiện hàng",
      "Tổng danh mục VT",
      "Đã chụp ảnh",
      "Đạt QC",
      "Thiếu / Lỗi",
      "Tổng số lượng SP",
      "Trạng thái kiện",
      "Người phụ trách"
    ];
    const rows = [headers];
    (shipments || []).forEach((s, idx) => {
      const hasFullItems = Array.isArray(s.items);
      const itemLen = hasFullItems ? s.items.length : (s.itemCount || 0);
      const photoCnt = hasFullItems
        ? s.items.filter((i) => i.photos && i.photos.length > 0).length
        : (s.photographedCount || 0);
      const okCnt = hasFullItems
        ? s.items.filter((i) => i.status === "ok").length
        : (s.okCount || 0);
      const issueCnt = hasFullItems
        ? s.items.filter((i) => i.status === "issue").length
        : (s.issueCount || 0);
      const sumQty = hasFullItems
        ? s.items.reduce((acc, i) => {
            const q = (i.actualQty !== undefined && i.actualQty !== "") ? Number(i.actualQty) : (Number(i.qty) || 0);
            return acc + (Number.isFinite(q) ? q : 0);
          }, 0)
        : (s.totalQty || 0);
      const isDone = s.isLocked || (itemLen > 0 && photoCnt === itemLen && issueCnt === 0);
      rows.push([
        idx + 1,
        s.date || "",
        s.project || s.customer || "—",
        s.vehicle || "—",
        s.code || "",
        itemLen,
        `${photoCnt}/${itemLen}`,
        okCnt,
        issueCnt,
        sumQty,
        s.isLocked ? "Đã khóa niêm phong" : (isDone ? "Hoàn tất" : "Đang đóng gói"),
        s.staff || ""
      ]);
    });
    return "\uFEFF" + rows.map((r) =>
      r.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(",")
    ).join("\r\n");
  }

  function getItemFolderName(item, namingMode = "id_only") {
    const fid = item.folderId || "0001";
    if (namingMode === "id_code") {
      return `${fid}_${sanitizeWinName(item.code, "VT")}`;
    }
    if (namingMode === "id_code_name") {
      return `${fid}_${sanitizeWinName(item.code, "VT")}_${sanitizeWinName(item.name, "VatTu")}`;
    }
    return fid; // Default "0001"
  }

  function buildItemInfoTxt(item, shipment) {
    const statusMap = {
      pending: "Chờ kiểm / Chưa chốt",
      ok: "ĐẠT (Đủ số lượng & ngoại quan)",
      issue: "CẢNH BÁO (Thiếu số lượng / Lỗi)"
    };
    const lines = [
      "==================================================",
      "           PHIẾU THÔNG TIN VẬT TƯ XUẤT KHO        ",
      "==================================================",
      `Ngày xuất      : ${shipment.date || ""}`,
      `Công trình     : ${shipment.project ? shipment.project : "(Không có công trình)"}`,
      `Ghi chú chuyến : ${shipment.shipmentNote || "—"}`,
      `Xe vận chuyển  : ${shipment.vehicle || "—"}`,
      `Mã kiện hàng   : ${shipment.code || ""}`,
      `Người phụ trách: ${shipment.staff || "—"}`,
      "--------------------------------------------------",
      `Thư mục STT    : ${item.folderId}`,
      `Mã vật tư (BC) : ${item.code}`,
      `Tên vật tư     : ${item.name}`,
      `Quy cách / SN  : ${item.spec || "—"}`,
      `SL yêu cầu     : ${item.qty} ${item.unit || "cái"}`,
      `SL thực xuất   : ${item.actualQty !== undefined ? item.actualQty : item.qty} ${item.unit || "cái"}`,
      `Trạng thái QC  : ${statusMap[item.status] || item.status}`,
      `Số ảnh đã chụp : ${(item.photos || []).length} ảnh`,
      `Ghi chú        : ${item.note || "Không có"}`,
      "--------------------------------------------------"
    ];
    if (item.photos && item.photos.length) {
      lines.push("Danh sách file ảnh trong thư mục:");
      item.photos.forEach((p, idx) => {
        const who = p.capturedBy ? ` • Người chụp: ${p.capturedBy}` : "";
        lines.push(`  ${idx + 1}. anh_${String(idx + 1).padStart(2, "0")}.jpg  (Lúc: ${p.capturedAt || "—"}${who})`);
      });
    }
    const payloads = window.BarcodeEngine.buildBarcodePayloads(item, shipment, shipment.labelDesign);
    lines.push(`File mã vạch   : barcode_${item.folderId}.png`);
    lines.push(`Dữ liệu Barcode: ${payloads.code128Payload}`);
    lines.push("==================================================");
    return lines.join("\r\n");
  }

  function buildPackingListCSV(shipment) {
    const statusMap = { pending: "Chờ kiểm", ok: "Đạt", issue: "Thiếu/Lỗi" };
    const headers = [
      "Thư mục",
      "Mã vật tư (Barcode)",
      "Tên vật tư",
      "Quy cách / Serial",
      "SL Yêu cầu",
      "SL Thực xuất",
      "Chênh lệch",
      "ĐVT",
      "Số ảnh chụp",
      "Trạng thái QC",
      "Tên thư mục lưu",
      "Ghi chú"
    ];

    const rows = [headers];
    (shipment.items || []).forEach((item) => {
      const reqQty = Number(item.qty) || 0;
      const actQty = item.actualQty !== undefined && item.actualQty !== "" ? Number(item.actualQty) : reqQty;
      const diff = actQty - reqQty;
      rows.push([
        item.folderId,
        item.code,
        item.name,
        item.spec || "",
        reqQty,
        actQty,
        diff === 0 ? "Đủ" : (diff > 0 ? `+${diff}` : `${diff}`),
        item.unit || "cái",
        (item.photos || []).length,
        statusMap[item.status] || "Chờ kiểm",
        getItemFolderName(item, shipment.folderNaming),
        item.note || ""
      ]);
    });

    return "\uFEFF" + rows.map((r) =>
      r.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(",")
    ).join("\r\n");
  }

  function escapeHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function buildHandoverHTML(shipment) {
    const items = shipment.items || [];
    const total = items.length;
    const photographed = items.filter((i) => i.photos && i.photos.length > 0).length;
    const okCount = items.filter((i) => i.status === "ok").length;
    const issueCount = items.filter((i) => i.status === "issue").length;

    const allPhotoGalleries = {};
    if (shipment.overviewPhotos && shipment.overviewPhotos.length) {
      allPhotoGalleries["__OV__"] = shipment.overviewPhotos.map((p, idx) => ({
        src: p.dataUrl,
        caption: `0000_TONG_QUAN_KIEN / kien_${String(idx + 1).padStart(2, "0")}.jpg • ${p.capturedAt || ""}${p.capturedBy ? " • NV: " + p.capturedBy : ""}`
      }));
    }

    const overviewHtml = (shipment.overviewPhotos && shipment.overviewPhotos.length)
      ? `<div class="section">
          <h3>Ảnh tổng quan kiện hàng (0000_TONG_QUAN_KIEN) — Click ảnh để phóng to</h3>
          <div class="ov-grid">
            ${shipment.overviewPhotos.map((p, idx) => `
              <div class="ov-card" onclick="openGallery('__OV__', ${idx})" style="cursor:zoom-in">
                <img src="${p.dataUrl}" alt="Kiện ${idx + 1}"/>
                <div class="cap">kien_${String(idx + 1).padStart(2, "0")}.jpg • ${escapeHtml(p.capturedAt || "")}</div>
              </div>
            `).join("")}
          </div>
        </div>`
      : "";

    const rowsHtml = items.map((item) => {
      const bcDataUrl = window.BarcodeEngine.renderBarcodeToDataURL(item, shipment, shipment.labelDesign);
      const payloads = window.BarcodeEngine.buildBarcodePayloads(item, shipment, shipment.labelDesign);
      const photos = item.photos || [];
      if (photos.length) {
        allPhotoGalleries[item.folderId] = photos.map((p, idx) => ({
          src: p.dataUrl,
          caption: `#${item.folderId} (${item.code} - ${item.name}) / anh_${String(idx + 1).padStart(2, "0")}.jpg • ${p.capturedAt || ""}${p.capturedBy ? " • NV: " + p.capturedBy : ""}`
        }));
      }
      const firstPhoto = photos[0] ? photos[0].dataUrl : null;
      const extraCount = photos.length > 1 ? photos.length - 1 : 0;
      const statusKey = photos.length === 0 ? "nophoto" : (item.status || "pending");
      const statusLabel = item.status === "ok"
        ? `<span class="badge ok">ĐẠT</span>`
        : (item.status === "issue" ? `<span class="badge issue">THIẾU/LỖI</span>` : `<span class="badge pending">CHỜ KIỂM</span>`);

      const actual = item.actualQty !== undefined && item.actualQty !== "" ? item.actualQty : item.qty;
      const searchData = escapeHtml(`${item.folderId} ${item.code} ${item.name} ${item.spec || ""} ${item.note || ""}`.toLowerCase());

      return `<tr class="item-row" data-status="${escapeHtml(item.status || "pending")}" data-hasphoto="${photos.length > 0 ? "1" : "0"}" data-search="${searchData}">
        <td class="mono center"><strong>${escapeHtml(item.folderId)}</strong></td>
        <td>
          <div class="item-title">${escapeHtml(item.name)}</div>
          <div class="item-sub">Mã: <strong>${escapeHtml(item.code)}</strong>${item.spec ? ` • QC/SN: ${escapeHtml(item.spec)}` : ""}</div>
          ${item.note ? `<div class="item-note">Ghi chú: ${escapeHtml(item.note)}</div>` : ""}
        </td>
        <td class="center"><strong>${escapeHtml(actual)}</strong> / ${escapeHtml(item.qty)} ${escapeHtml(item.unit || "cái")}</td>
        <td class="center">${statusLabel}</td>
        <td class="center">
          ${firstPhoto
            ? `<div class="thumb-wrap" onclick="openGallery('${escapeHtml(item.folderId)}', 0)" title="Click để xem phóng to toàn bộ ${photos.length} ảnh">
                <img class="photo-thumb" src="${firstPhoto}" alt="Ảnh"/>
                ${extraCount > 0 ? `<span class="more">+${extraCount} ảnh</span>` : ""}
               </div>`
            : `<span class="no-photo">Chưa chụp</span>`}
        </td>
        <td class="center">
          <img class="bc-thumb" src="${bcDataUrl}" alt="Barcode" onclick="openSingleImg(this.src, 'Barcode #${escapeHtml(item.folderId)} (${escapeHtml(payloads.code128Payload)})')" style="cursor:zoom-in"/>
          <div style="font-family:Consolas,monospace;font-size:10.5px;color:#475569;margin-top:3px">${escapeHtml(payloads.code128Payload)}</div>
        </td>
      </tr>`;
    }).join("");

    return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8"/>
<title>Biên Bản Xuất Hàng - ${escapeHtml(shipment.code)}</title>
<style>
  *{box-sizing:border-box}
  body{font-family:"Segoe UI",Arial,sans-serif;color:#0f172a;margin:0;padding:24px;background:#f8fafc}
  .sheet{max-width:1080px;margin:0 auto;background:#fff;padding:32px;border:1px solid #cbd5e1;border-radius:8px}
  .top-bar{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #0f172a;padding-bottom:16px;margin-bottom:20px}
  h1{margin:0 0 6px;font-size:22px;letter-spacing:.3px;text-transform:uppercase}
  .subtitle{color:#475569;font-size:13px}
  .print-btn{background:#0284c7;color:#fff;border:none;padding:10px 18px;border-radius:6px;font-weight:700;cursor:pointer;font-size:14px}
  .meta-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;background:#f1f5f9;padding:14px;border-radius:6px;margin-bottom:20px;font-size:13px}
  .meta-grid div strong{display:block;font-size:15px;margin-top:2px;color:#0f172a}
  .section{margin-bottom:22px}
  .section h3{margin:0 0 10px;font-size:15px;text-transform:uppercase;color:#1e293b}
  .ov-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
  .ov-card{border:1px solid #cbd5e1;border-radius:6px;overflow:hidden;background:#fff}
  .ov-card img{width:100%;height:130px;object-fit:cover;display:block}
  .ov-card .cap{font-size:11px;padding:4px 6px;color:#475569;background:#f8fafc}
  table{width:100%;border-collapse:collapse;font-size:12.5px}
  th,td{border:1px solid #cbd5e1;padding:8px;vertical-align:middle}
  th{background:#0f172a;color:#fff;text-transform:uppercase;font-size:11.5px;letter-spacing:.4px}
  .center{text-align:center}
  .mono{font-family:Consolas,monospace;font-size:13px}
  .item-title{font-weight:700;font-size:13.5px;margin-bottom:2px}
  .item-sub{color:#334155;font-size:12px}
  .item-note{color:#b45309;font-size:11.5px;margin-top:3px;font-style:italic}
  .photo-thumb{width:84px;height:64px;object-fit:cover;border-radius:4px;border:1px solid #cbd5e1;display:block;margin:0 auto}
  .thumb-wrap{position:relative;display:inline-block;cursor:zoom-in}
  .thumb-wrap:hover .photo-thumb{border-color:#0284c7;transform:scale(1.03)}
  .filter-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px;background:#f8fafc;padding:10px;border:1px solid #cbd5e1;border-radius:6px}
  .filter-bar input{flex:1;min-width:220px;padding:7px 10px;border:1px solid #94a3b8;border-radius:5px;font-size:13px}
  .f-btn{padding:6px 11px;border:1px solid #cbd5e1;background:#fff;border-radius:5px;cursor:pointer;font-weight:700;font-size:12px}
  .f-btn.active{background:#0f172a;color:#fff;border-color:#0f172a}
  .lb{position:fixed;inset:0;background:rgba(2,6,23,.92);display:none;flex-direction:column;align-items:center;justify-content:center;z-index:9999;padding:16px}
  .lb.open{display:flex}
  .lb img{max-width:92vw;max-height:80vh;border-radius:6px;background:#fff}
  .lb-cap{color:#f8fafc;font-family:Consolas,monospace;margin-top:10px;font-size:13px;text-align:center}
  .lb-nav{display:flex;gap:10px;margin-top:12px}
  .lb-nav button,.lb-nav a{background:#1e293b;color:#fff;border:1px solid #475569;padding:7px 14px;border-radius:6px;cursor:pointer;font-weight:700;text-decoration:none;font-size:12.5px}
  .thumb-wrap .more{position:absolute;right:2px;bottom:2px;background:rgba(15,23,42,.82);color:#fff;font-size:10px;padding:1px 5px;border-radius:3px;font-weight:700}
  .bc-thumb{height:48px;max-width:165px;object-fit:contain;display:block;margin:0 auto}
  .no-photo{color:#94a3b8;font-size:11px;font-style:italic}
  .badge{display:inline-block;padding:2px 7px;border-radius:99px;font-size:10.5px;font-weight:700}
  .badge.ok{background:#dcfce7;color:#166534}
  .badge.issue{background:#fee2e2;color:#991b1b}
  .badge.pending{background:#e2e8f0;color:#475569}
  .signatures{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;margin-top:36px;text-align:center;font-size:13px}
  .sig-box{padding-top:8px;min-height:110px}
  .sig-box p{margin:4px 0;color:#64748b;font-size:12px}
  @media print{
    body{background:#fff;padding:0}
    .sheet{border:none;padding:0;max-width:none}
    .print-btn{display:none}
    tr{page-break-inside:avoid}
  }
</style>
</head>
<body>
  <div class="sheet">
    <div class="top-bar">
      <div>
        <h1>Biên Bản Kiểm Đếm & Xuất Kho Kiện Hàng</h1>
        <div class="subtitle">Hồ sơ đối soát hình ảnh thực tế & mã vạch từng vật tư trong kiện</div>
      </div>
      <button class="print-btn" onclick="window.print()">🖨️ In Biên Bản / Lưu PDF</button>
    </div>

    <div class="meta-grid">
      <div>Ngày xuất kho<strong>${escapeHtml(shipment.date || "—")}</strong></div>
      <div>${shipment.project ? "Công trình" : "Ghi chú (Không có CT)"}<strong>${escapeHtml(shipment.project || shipment.shipmentNote || "Xuất lẻ")}</strong></div>
      <div>Chuyến xe / Kiện<strong>${escapeHtml((shipment.vehicle ? shipment.vehicle + " • " : "") + (shipment.code || ""))}</strong></div>
      <div>Người phụ trách<strong>${escapeHtml(shipment.staff || "—")}</strong></div>
      <div>Tổng danh mục<strong>${total} vật tư</strong></div>
      <div>Đã chụp hình ảnh<strong>${photographed} / ${total} mục</strong></div>
      <div>Kiểm đạt (OK)<strong>${okCount} mục</strong></div>
      <div>Cảnh báo / Thiếu<strong>${issueCount} mục</strong></div>
    </div>

    ${overviewHtml}

    <div class="section">
      <h3>Bảng kê chi tiết vật tư, hình ảnh & mã vạch (Click vào ảnh để phóng to kiểm tra)</h3>
      <div class="filter-bar">
        <input id="repSearch" type="text" placeholder="🔍 Tra cứu nhanh Mã VT, Tên vật tư, Số Serial, Ghi chú..." oninput="applyRepFilter()" />
        <button class="f-btn active" onclick="setRepMode('all', this)">Tất cả (${total})</button>
        <button class="f-btn" onclick="setRepMode('ok', this)">✅ Đạt (${okCount})</button>
        <button class="f-btn" onclick="setRepMode('issue', this)">⚠️ Thiếu/Lỗi (${issueCount})</button>
        <button class="f-btn" onclick="setRepMode('nophoto', this)">📷 Chưa chụp (${total - photographed})</button>
      </div>
      <table>
        <thead>
          <tr>
            <th style="width:58px">Folder</th>
            <th>Thông tin vật tư</th>
            <th style="width:105px">SL Thực/YC</th>
            <th style="width:86px">QC</th>
            <th style="width:104px">Ảnh thực tế</th>
            <th style="width:178px">Mã vạch (Code 128)</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>

    <div class="signatures">
      <div class="sig-box"><strong>NGƯỜI LẬP / XUẤT KHO</strong><p>(Ký và ghi rõ họ tên)</p></div>
      <div class="sig-box"><strong>KIỂM SOÁT CHẤT LƯỢNG (QC)</strong><p>(Ký và ghi rõ họ tên)</p></div>
      <div class="sig-box"><strong>ĐƠN VỊ VẬN CHUYỂN / NHẬN HÀNG</strong><p>(Ký và ghi rõ họ tên)</p></div>
    </div>
  </div>

  <div id="repLb" class="lb" onclick="if(event.target===this)closeLb()">
    <img id="repLbImg" src="" alt="Preview"/>
    <div id="repLbCap" class="lb-cap"></div>
    <div class="lb-nav">
      <button id="repPrevBtn" onclick="stepLb(-1)">◀ Ảnh trước</button>
      <button id="repNextBtn" onclick="stepLb(1)">Ảnh sau ▶</button>
      <a id="repDlBtn" href="#" download="anh_xuat_hang.jpg">⬇️ Tải ảnh này</a>
      <button onclick="closeLb()">✕ Đóng (Esc)</button>
    </div>
  </div>

  <script>
    const GALLERIES = ${JSON.stringify(allPhotoGalleries)};
    let curGal = [], curIdx = 0, repMode = 'all';
    function setRepMode(m, btn) {
      repMode = m;
      document.querySelectorAll('.f-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      applyRepFilter();
    }
    function applyRepFilter() {
      const q = (document.getElementById('repSearch').value || '').trim().toLowerCase();
      document.querySelectorAll('.item-row').forEach(tr => {
        const st = tr.getAttribute('data-status');
        const hp = tr.getAttribute('data-hasphoto');
        const s = tr.getAttribute('data-search') || '';
        let ok = true;
        if (repMode === 'ok' && st !== 'ok') ok = false;
        if (repMode === 'issue' && st !== 'issue') ok = false;
        if (repMode === 'nophoto' && hp === '1') ok = false;
        if (q && !s.includes(q)) ok = false;
        tr.style.display = ok ? '' : 'none';
      });
    }
    function openGallery(key, idx) {
      curGal = GALLERIES[key] || [];
      if (!curGal.length) return;
      curIdx = idx || 0;
      showLbFrame();
      document.getElementById('repLb').classList.add('open');
    }
    function openSingleImg(src, cap) {
      curGal = [{ src, caption: cap }];
      curIdx = 0;
      showLbFrame();
      document.getElementById('repLb').classList.add('open');
    }
    function showLbFrame() {
      const item = curGal[curIdx];
      if (!item) return;
      document.getElementById('repLbImg').src = item.src;
      document.getElementById('repLbCap').textContent = (curGal.length > 1 ? '[' + (curIdx + 1) + '/' + curGal.length + '] ' : '') + item.caption;
      document.getElementById('repDlBtn').href = item.src;
      document.getElementById('repPrevBtn').style.display = curGal.length > 1 ? '' : 'none';
      document.getElementById('repNextBtn').style.display = curGal.length > 1 ? '' : 'none';
    }
    function stepLb(d) {
      if (!curGal.length) return;
      curIdx = (curIdx + d + curGal.length) % curGal.length;
      showLbFrame();
    }
    function closeLb() { document.getElementById('repLb').classList.remove('open'); }
    document.addEventListener('keydown', e => {
      if (!document.getElementById('repLb').classList.contains('open')) return;
      if (e.key === 'Escape') closeLb();
      if (e.key === 'ArrowRight') stepLb(1);
      if (e.key === 'ArrowLeft') stepLb(-1);
    });
  </script>
</body>
</html>`;
  }

  function dataUrlToBlob(dataUrl) {
    const parts = String(dataUrl).split(",");
    const mimeMatch = parts[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
    const binStr = atob(parts[1] || "");
    const len = binStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }

  async function writeFileToDir(dirHandle, filename, content) {
    const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(content);
    await writable.close();
  }

  /**
   * Instant single-item write for Auto-Sync mode (called right after taking a photo!)
   */
  async function syncSingleItemToDisk(baseDirHandle, shipment, item) {
    if (!baseDirHandle) return;
    const shipDir = await resolveShipmentDirHandle(baseDirHandle, shipment);
    const folderName = getItemFolderName(item, shipment.folderNaming);
    const itemDir = await shipDir.getDirectoryHandle(folderName, { create: true });

    // 1. Write photos
    const photos = item.photos || [];
    for (let i = 0; i < photos.length; i++) {
      const pBlob = await dataUrlToBlob(photos[i].dataUrl);
      const fname = `anh_${String(i + 1).padStart(2, "0")}.jpg`;
      await writeFileToDir(itemDir, fname, pBlob);
    }

    // 2. Write barcode PNG
    const bcBlob = await window.BarcodeEngine.renderBarcodeToBlob(item, shipment, shipment.labelDesign);
    await writeFileToDir(itemDir, `barcode_${item.folderId}.png`, bcBlob);

    // 3. Write info text
    await writeFileToDir(itemDir, `thong_tin_${item.folderId}.txt`, buildItemInfoTxt(item, shipment));

    // 4. Refresh root summary CSV
    await writeFileToDir(shipDir, "BANG_KE_XUAT_HANG.csv", buildPackingListCSV(shipment));
  }

  async function syncOverviewToDisk(baseDirHandle, shipment) {
    if (!baseDirHandle) return;
    const shipDir = await resolveShipmentDirHandle(baseDirHandle, shipment);
    const ovDir = await shipDir.getDirectoryHandle("0000_TONG_QUAN_KIEN", { create: true });
    const photos = shipment.overviewPhotos || [];
    for (let i = 0; i < photos.length; i++) {
      const pBlob = await dataUrlToBlob(photos[i].dataUrl);
      await writeFileToDir(ovDir, `kien_${String(i + 1).padStart(2, "0")}.jpg`, pBlob);
    }
  }

  /**
   * Full folder tree export directly to local hard drive
   */
  async function syncFullShipmentToDisk(baseDirHandle, shipment, onProgress) {
    const rootName = getShipmentRootName(shipment);
    const batchName = getBatchFolderName(shipment);
    const shipDir = await resolveShipmentDirHandle(baseDirHandle, shipment);

    // 1. Overview folder
    const ovDir = await shipDir.getDirectoryHandle("0000_TONG_QUAN_KIEN", { create: true });
    const ovPhotos = shipment.overviewPhotos || [];
    for (let i = 0; i < ovPhotos.length; i++) {
      const pBlob = await dataUrlToBlob(ovPhotos[i].dataUrl);
      await writeFileToDir(ovDir, `kien_${String(i + 1).padStart(2, "0")}.jpg`, pBlob);
    }

    // 2. Each item folder 0001..0050
    const items = shipment.items || [];
    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      if (onProgress) onProgress(idx + 1, items.length, item);

      const folderName = getItemFolderName(item, shipment.folderNaming);
      const itemDir = await shipDir.getDirectoryHandle(folderName, { create: true });

      const photos = item.photos || [];
      for (let p = 0; p < photos.length; p++) {
        const pBlob = await dataUrlToBlob(photos[p].dataUrl);
        await writeFileToDir(itemDir, `anh_${String(p + 1).padStart(2, "0")}.jpg`, pBlob);
      }

      const bcBlob = await window.BarcodeEngine.renderBarcodeToBlob(item, shipment, shipment.labelDesign);
      await writeFileToDir(itemDir, `barcode_${item.folderId}.png`, bcBlob);
      await writeFileToDir(itemDir, `thong_tin_${item.folderId}.txt`, buildItemInfoTxt(item, shipment));
    }

    // 3. Root summary, master crate barcode & handover report & JSON backup
    if (window.BarcodeEngine && window.BarcodeEngine.renderShipmentMasterBarcodeDataURL) {
      const masterBcUrl = window.BarcodeEngine.renderShipmentMasterBarcodeDataURL(shipment);
      await writeFileToDir(shipDir, `barcode_kien_${sanitizeWinName(shipment.code, "KIEN")}.png`, dataUrlToBlob(masterBcUrl));
    }
    await writeFileToDir(shipDir, "BANG_KE_XUAT_HANG.csv", buildPackingListCSV(shipment));
    await writeFileToDir(shipDir, "BIEN_BAN_BAN_GIAO.html", buildHandoverHTML(shipment));
    await writeFileToDir(shipDir, "du_lieu_kien_hang.json", JSON.stringify(shipment, null, 2));

    return getShipmentFullRelativePath(shipment);
  }

  /**
   * Package entire single shipment folder tree into a .zip preserving Date / Project / Vehicle_Crate hierarchy!
   */
  async function exportShipmentZip(shipment, onProgress) {
    const zip = new window.ZipBuilder();
    const fullRelPath = getShipmentFullRelativePath(shipment);
    const zipFileBase = getShipmentFolderChain(shipment).join("_");

    // 1. Overview folder
    const ovPhotos = shipment.overviewPhotos || [];
    if (ovPhotos.length === 0) {
      zip.addText(`${fullRelPath}/0000_TONG_QUAN_KIEN/README.txt`, "Thư mục lưu ảnh tổng quan xe / kiện hàng trước và sau đóng gói.\r\n");
    } else {
      for (let i = 0; i < ovPhotos.length; i++) {
        const pBlob = await dataUrlToBlob(ovPhotos[i].dataUrl);
        await zip.addBlob(`${fullRelPath}/0000_TONG_QUAN_KIEN/kien_${String(i + 1).padStart(2, "0")}.jpg`, pBlob);
      }
    }

    // 2. Item folders
    const items = shipment.items || [];
    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      if (onProgress) onProgress(idx + 1, items.length, item);

      const folderName = getItemFolderName(item, shipment.folderNaming);
      const basePath = `${fullRelPath}/${folderName}`;

      const photos = item.photos || [];
      for (let p = 0; p < photos.length; p++) {
        const pBlob = await dataUrlToBlob(photos[p].dataUrl);
        await zip.addBlob(`${basePath}/anh_${String(p + 1).padStart(2, "0")}.jpg`, pBlob);
      }

      const bcBlob = await window.BarcodeEngine.renderBarcodeToBlob(item, shipment, shipment.labelDesign);
      await zip.addBlob(`${basePath}/barcode_${item.folderId}.png`, bcBlob);
      zip.addText(`${basePath}/thong_tin_${item.folderId}.txt`, buildItemInfoTxt(item, shipment));
    }

    // 3. Root files + Master crate barcode
    if (window.BarcodeEngine && window.BarcodeEngine.renderShipmentMasterBarcodeDataURL) {
      const masterBcUrl = window.BarcodeEngine.renderShipmentMasterBarcodeDataURL(shipment);
      await zip.addBlob(`${fullRelPath}/barcode_kien_${sanitizeWinName(shipment.code, "KIEN")}.png`, dataUrlToBlob(masterBcUrl));
    }
    zip.addText(`${fullRelPath}/BANG_KE_XUAT_HANG.csv`, buildPackingListCSV(shipment));
    zip.addText(`${fullRelPath}/BIEN_BAN_BAN_GIAO.html`, buildHandoverHTML(shipment));
    zip.addText(`${fullRelPath}/du_lieu_kien_hang.json`, JSON.stringify(shipment, null, 2));

    const zipBlob = zip.buildBlob();
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${zipFileBase}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    return `${zipFileBase}.zip`;
  }

  /**
   * Package MULTIPLE shipments (entire batch/order) into a single multi-crate .zip
   */
  async function exportMultiShipmentsZip(shipments, batchTitle, onProgress) {
    const zip = new window.ZipBuilder();
    const topFolder = sanitizeWinName(batchTitle || `LO-XUAT-HANG_${new Date().toISOString().slice(0, 10)}`, "LO-XUAT-HANG");

    const dates = Array.from(new Set((shipments || []).map((s) => s.date).filter(Boolean)));
    const summaryPath = dates.length === 1
      ? `${sanitizeWinName(dates[0], "HOM-NAY")}/TONG_HOP_NGAY_${sanitizeWinName(dates[0], "HOM-NAY")}.csv`
      : `TONG_HOP_CAC_XE_KIEN.csv`;
    zip.addText(summaryPath, buildMultiShipmentsSummaryCSV(shipments));

    for (let sIdx = 0; sIdx < shipments.length; sIdx++) {
      const entry = shipments[sIdx];
      const shipment = Array.isArray(entry.items)
        ? entry
        : (window.AppCurrentShipmentGetter && window.AppCurrentShipmentGetter(entry.id))
          || (await window.StorageDB.getShipmentById(entry.id));
      if (!shipment) continue;
      const shipFolder = getShipmentFullRelativePath(shipment);
      if (onProgress) onProgress(sIdx + 1, shipments.length, shipment.code);

      const ovPhotos = shipment.overviewPhotos || [];
      for (let i = 0; i < ovPhotos.length; i++) {
        await zip.addBlob(`${shipFolder}/0000_TONG_QUAN_KIEN/kien_${String(i + 1).padStart(2, "0")}.jpg`, dataUrlToBlob(ovPhotos[i].dataUrl));
      }

      const items = shipment.items || [];
      for (let idx = 0; idx < items.length; idx++) {
        const item = items[idx];
        const folderName = getItemFolderName(item, shipment.folderNaming);
        const basePath = `${shipFolder}/${folderName}`;

        const photos = item.photos || [];
        for (let p = 0; p < photos.length; p++) {
          await zip.addBlob(`${basePath}/anh_${String(p + 1).padStart(2, "0")}.jpg`, dataUrlToBlob(photos[p].dataUrl));
        }
        const bcBlob = await window.BarcodeEngine.renderBarcodeToBlob(item, shipment, shipment.labelDesign);
        await zip.addBlob(`${basePath}/barcode_${item.folderId}.png`, bcBlob);
        zip.addText(`${basePath}/thong_tin_${item.folderId}.txt`, buildItemInfoTxt(item, shipment));
      }

      if (window.BarcodeEngine && window.BarcodeEngine.renderShipmentMasterBarcodeDataURL) {
        const masterBcUrl = window.BarcodeEngine.renderShipmentMasterBarcodeDataURL(shipment);
        await zip.addBlob(`${shipFolder}/barcode_kien_${sanitizeWinName(shipment.code, "KIEN")}.png`, dataUrlToBlob(masterBcUrl));
      }
      zip.addText(`${shipFolder}/BANG_KE_XUAT_HANG.csv`, buildPackingListCSV(shipment));
      zip.addText(`${shipFolder}/BIEN_BAN_BAN_GIAO.html`, buildHandoverHTML(shipment));
      zip.addText(`${shipFolder}/du_lieu_kien_hang.json`, JSON.stringify(shipment, null, 2));
    }

    const zipBlob = zip.buildBlob();
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${topFolder}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    return `${topFolder}.zip`;
  }

  function openHandoverPreview(shipment) {
    const html = buildHandoverHTML(shipment);
    const win = window.open("", "_blank");
    if (win) {
      win.document.open();
      win.document.write(html);
      win.document.close();
    } else {
      // Fallback download if popup blocked
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `BIEN_BAN_${getShipmentRootName(shipment)}.html`;
      a.click();
    }
  }

  function exportGlobalSearchCSV(records) {
    const statusMap = { pending: "Chờ kiểm", ok: "Đạt", issue: "Thiếu/Lỗi" };
    const headers = [
      "Đợt / Lô xuất",
      "Mã kiện",
      "Khách hàng / Dự án",
      "Ngày xuất",
      "Folder STT",
      "Mã vật tư",
      "Tên vật tư",
      "Quy cách / Serial",
      "SL Yêu cầu",
      "SL Thực xuất",
      "ĐVT",
      "Trạng thái QC",
      "Số ảnh",
      "Giờ chụp",
      "Người đóng gói",
      "Ghi chú"
    ];
    const rows = [headers];
    (records || []).forEach((r) => {
      rows.push([
        r.batchGroup || "—",
        r.shipmentCode || "",
        r.customer || "",
        r.date || "",
        r.folderId || "",
        r.code || "",
        r.name || "",
        r.spec || "",
        r.qty,
        r.actualQty,
        r.unit || "cái",
        statusMap[r.status] || "Chờ kiểm",
        r.photoCount || 0,
        r.capturedAt || "—",
        r.capturedBy || "—",
        r.note || ""
      ]);
    });
    const csv = "\uFEFF" + rows.map((row) =>
      row.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")
    ).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `TRUY_XUAT_VAT_TU_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  window.ReportExporter = {
    sanitizeWinName,
    getProjectOrNoteDisplay,
    getShipmentFolderChain,
    getShipmentFullRelativePath,
    getBatchFolderName,
    getShipmentRootName,
    getItemFolderName,
    buildItemInfoTxt,
    buildPackingListCSV,
    buildMultiShipmentsSummaryCSV,
    exportGlobalSearchCSV,
    buildHandoverHTML,
    syncSingleItemToDisk,
    syncOverviewToDisk,
    syncFullShipmentToDisk,
    exportShipmentZip,
    exportMultiShipmentsZip,
    openHandoverPreview
  };
})();
