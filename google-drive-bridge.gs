/**
 * ============================================================================
 * CẦU NỐI KÉP GOOGLE DRIVE + GOOGLE SHEETS CHO XUẤT HÀNG PRO
 * - Lưu cây thư mục Hình ảnh & Barcode tại Drive: 1jphKc4fBj88SJUOCrOHgcwEF-wK4m8BR
 * - Lưu & tổng hợp Dữ liệu xuất hàng tại Sheet : 1yoXpUBKMZ3RJEj4KVnJut3kskn_jGNSVOkLQ9eacqeU
 * ============================================================================
 */

const DEFAULT_ROOT_FOLDER_ID = "1jphKc4fBj88SJUOCrOHgcwEF-wK4m8BR";
const DEFAULT_SPREADSHEET_ID = "1yoXpUBKMZ3RJEj4KVnJut3kskn_jGNSVOkLQ9eacqeU";

function doGet(e) {
  return jsonResponse({
    ok: true,
    service: "XuatHangPro Drive + Sheets Bridge",
    defaultFolderId: DEFAULT_ROOT_FOLDER_ID,
    defaultSpreadsheetId: DEFAULT_SPREADSHEET_ID
  });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(28000);

  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: "Không nhận được dữ liệu gửi lên." });
    }

    const body = JSON.parse(e.postData.contents);
    const action = body.action || "ping";
    const rootFolderId = (body.rootFolderId || DEFAULT_ROOT_FOLDER_ID).trim();
    const spreadsheetId = (body.spreadsheetId || DEFAULT_SPREADSHEET_ID).trim();
    const rootFolder = DriveApp.getFolderById(rootFolderId);

    // 1. Kiểm tra kết nối đồng thời tới cả Folder Drive & File Google Sheet
    if (action === "ping") {
      let sheetTitle = "";
      let sheetUrl = "";
      if (spreadsheetId) {
        const ss = SpreadsheetApp.openById(spreadsheetId);
        ensureStandardTabs(ss);
        sheetTitle = ss.getName();
        sheetUrl = ss.getUrl();
      }
      return jsonResponse({
        ok: true,
        folderId: rootFolder.getId(),
        folderName: rootFolder.getName(),
        folderUrl: rootFolder.getUrl(),
        spreadsheetId: spreadsheetId,
        sheetTitle: sheetTitle,
        sheetUrl: sheetUrl
      });
    }

    // 2. Tạo hoặc lấy thư mục gốc của Xe/Kiện theo chuỗi phân cấp Ngày / Công trình / Xe-Kiện
    if (action === "ensure_shipment") {
      const resolved = resolveFolderChain(rootFolder, body.batchFolderName || "");
      const parentFolder = resolved.leafFolder;
      const dateFolder = resolved.firstFolder || rootFolder;
      if (body.summaryCsvText) {
        const csvBlob = Utilities.newBlob(String(body.summaryCsvText), "text/csv;charset=utf-8", "TONG_HOP_CAC_XE_TRONG_NGAY.csv");
        upsertFile(dateFolder, "TONG_HOP_CAC_XE_TRONG_NGAY.csv", csvBlob);
      }
      const shipFolderName = sanitizeName(body.shipmentFolderName || "XE-KIEN-01");
      const shipFolder = getOrCreateSubFolder(parentFolder, shipFolderName);

      if (spreadsheetId && body.sheetMeta) {
        syncShipmentRowToSheet(spreadsheetId, body.sheetMeta, shipFolder.getUrl());
      }

      return jsonResponse({
        ok: true,
        batchFolderId: dateFolder.getId(),
        batchFolderUrl: dateFolder.getUrl(),
        shipmentFolderId: shipFolder.getId(),
        shipmentFolderName: shipFolder.getName(),
        shipmentFolderUrl: shipFolder.getUrl()
      });
    }

    // 3. Đẩy file ảnh + mã vạch vào thư mục Drive VÀ cập nhật tức thời dòng dữ liệu trên Google Sheet
    if (action === "upload_batch") {
      let shipFolder;
      if (body.shipmentFolderId) {
        shipFolder = DriveApp.getFolderById(body.shipmentFolderId);
      } else {
        const parentFolder = resolveFolderChain(rootFolder, body.batchFolderName || "").leafFolder;
        const shipFolderName = sanitizeName(body.shipmentFolderName || "XE-KIEN-01");
        shipFolder = getOrCreateSubFolder(parentFolder, shipFolderName);
      }

      let targetFolder = shipFolder;
      if (body.subFolderName && String(body.subFolderName).trim() !== "") {
        targetFolder = getOrCreateSubFolder(shipFolder, sanitizeName(body.subFolderName));
      }

      const files = body.files || [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const fileName = sanitizeName(f.name || ("file_" + (i + 1)));
        const mimeType = f.mimeType || "application/octet-stream";
        const blob = f.base64
          ? Utilities.newBlob(Utilities.base64Decode(f.base64), mimeType, fileName)
          : Utilities.newBlob(String(f.text || ""), mimeType, fileName);
        upsertFile(targetFolder, fileName, blob);
      }

      if (body.rootBarcodeFile && body.rootBarcodeFile.base64) {
        const rbf = body.rootBarcodeFile;
        const rbName = sanitizeName(rbf.name || "barcode_xe.png");
        upsertFile(shipFolder, rbName, Utilities.newBlob(Utilities.base64Decode(rbf.base64), rbf.mimeType || "image/png", rbName));
      }

      const shipUrl = shipFolder.getUrl();
      const targetUrl = targetFolder.getUrl();

      // Tự động ghi/cập nhật sang Google Sheet!
      if (spreadsheetId) {
        if (body.sheetMeta) {
          syncShipmentRowToSheet(spreadsheetId, body.sheetMeta, shipUrl);
        }
        if (body.sheetItem) {
          upsertSingleItemToSheet(spreadsheetId, body.sheetItem, targetUrl);
        }
        if (body.sheetAllItems && Array.isArray(body.sheetAllItems)) {
          replaceAllShipmentItemsInSheet(spreadsheetId, body.sheetMeta ? body.sheetMeta.id : "", body.sheetAllItems, shipUrl);
        }
      }

      return jsonResponse({
        ok: true,
        shipmentFolderId: shipFolder.getId(),
        shipmentFolderUrl: shipUrl,
        targetFolderId: targetFolder.getId(),
        targetFolderUrl: targetUrl
      });
    }

    // 4. [TEAM SYNC] Liệt kê các kiện hàng trên Google Drive
    if (action === "list_crates") {
      const crates = [];
      scanCratesInFolder(rootFolder, "", crates, 3);
      return jsonResponse({ ok: true, crates: crates });
    }

    // 5. [TEAM SYNC] Kéo dữ liệu 1 kiện hàng từ Google Drive về máy
    if (action === "pull_crate") {
      const file = DriveApp.getFileById(body.jsonFileId);
      return jsonResponse({ ok: true, shipmentJson: file.getBlob().getDataAsString("UTF-8") });
    }

    return jsonResponse({ ok: false, error: "Action không hợp lệ: " + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: err && err.message ? err.message : String(err) });
  } finally {
    lock.releaseLock();
  }
}

// ======================= GOOGLE SHEETS DATABASE HELPERS =======================

function ensureStandardTabs(ss) {
  let sShip = ss.getSheetByName("CHUYEN_XE_KIEN");
  if (!sShip) {
    sShip = ss.insertSheet("CHUYEN_XE_KIEN");
    sShip.appendRow([
      "Mã Định Danh (ID)", "Ngày Xuất", "Công Trình / Phân Loại", "Ghi Chú Chuyến",
      "Chuyến Xe / Biển Số", "Mã Kiện", "Tổng Danh Mục VT", "Đã Chụp Ảnh",
      "Tổng SL Sản Phẩm", "Trạng Thái Kiện", "Người Phụ Trách", "Link Folder Ảnh (Drive)", "Mã Vạch Chuyến Xe", "Cập Nhật Lúc"
    ]);
    sShip.setFrozenRows(1);
  }
  let sItem = ss.getSheetByName("CHI_TIET_VAT_TU");
  if (!sItem) {
    sItem = ss.insertSheet("CHI_TIET_VAT_TU");
    sItem.appendRow([
      "Khóa Vật Tư (Key_ID)", "Mã Kiện ID", "Ngày Xuất", "Công Trình / Ghi Chú",
      "Chuyến Xe", "Mã Kiện", "Folder STT", "Mã Vật Tư", "Tên Vật Tư", "Quy Cách / Serial",
      "SL Yêu Cầu", "SL Thực Xuất", "ĐVT", "Trạng Thái QC", "Số Ảnh",
      "Link Folder Ảnh VT (Drive)", "Người Chụp & Giờ Timemark / Ghi Chú"
    ]);
    sItem.setFrozenRows(1);
  }
  return { sShip: sShip, sItem: sItem };
}

function makeHyperlinkFormula(ss, url, label) {
  if (!url) return "";
  const locale = String(ss.getSpreadsheetLocale() || "vi_VN").toLowerCase();
  const sep = (locale.indexOf("vi") === 0 || locale.indexOf("de") === 0 || locale.indexOf("fr") === 0) ? ";" : ",";
  const safeLabel = String(label || "Mở Drive").replace(/"/g, "'");
  return '=HYPERLINK("' + url + '"' + sep + ' "' + safeLabel + '")';
}

function syncShipmentRowToSheet(spreadsheetId, meta, driveUrl) {
  const ss = SpreadsheetApp.openById(spreadsheetId);
  const tabs = ensureStandardTabs(ss);
  const sheet = tabs.sShip;
  const linkCell = makeHyperlinkFormula(ss, driveUrl, "📁 Mở Folder Xe/Kiện");
  const nowStr = Utilities.formatDate(new Date(), "Asia/Ho_Chi_Minh", "yyyy-MM-dd HH:mm:ss");

  const rowData = [
    meta.id,
    meta.date || "",
    meta.groupLabel || "",
    meta.shipmentNote || "",
    meta.vehicle || "",
    meta.code || "",
    Number(meta.itemCount) || 0,
    Number(meta.photographedCount) || 0,
    Number(meta.totalQty) || 0,
    meta.statusText || "Đang đóng gói",
    meta.staff || "",
    linkCell,
    meta.vehicleBarcodePayload || "",
    nowStr
  ];

  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(meta.id)) {
        sheet.getRange(i + 2, 1, 1, rowData.length).setValues([rowData]);
        return;
      }
    }
  }
  sheet.appendRow(rowData);
}

function formatItemSheetRow(ss, it, folderUrl) {
  const linkCell = makeHyperlinkFormula(ss, folderUrl, "🖼️ Xem Ảnh #" + (it.folderId || "0001"));
  return [
    it.keyId,
    it.shipmentId,
    it.date || "",
    it.groupLabel || "",
    it.vehicle || "",
    it.crateCode || "",
    "'" + String(it.folderId || "0001"),
    it.code || "",
    it.name || "",
    it.spec || "",
    Number(it.qty) || 0,
    Number(it.actualQty) || 0,
    it.unit || "cái",
    it.qcText || "CHỜ KIỂM",
    Number(it.photoCount) || 0,
    linkCell,
    it.auditNote || ""
  ];
}

function upsertSingleItemToSheet(spreadsheetId, it, itemFolderUrl) {
  const ss = SpreadsheetApp.openById(spreadsheetId);
  const tabs = ensureStandardTabs(ss);
  const sheet = tabs.sItem;
  const rowData = formatItemSheetRow(ss, it, itemFolderUrl);

  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const keys = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < keys.length; i++) {
      if (String(keys[i][0]) === String(it.keyId)) {
        sheet.getRange(i + 2, 1, 1, rowData.length).setValues([rowData]);
        return;
      }
    }
  }
  sheet.appendRow(rowData);
}

function replaceAllShipmentItemsInSheet(spreadsheetId, shipmentId, itemsArr, shipFolderUrl) {
  if (!shipmentId) return;
  const ss = SpreadsheetApp.openById(spreadsheetId);
  const tabs = ensureStandardTabs(ss);
  const sheet = tabs.sItem;

  const lastRow = sheet.getLastRow();
  let keptRows = [];
  let existingLinkMap = {};

  if (lastRow >= 2) {
    const formulas = sheet.getRange(2, 16, lastRow - 1, 1).getFormulas();
    const values = sheet.getRange(2, 1, lastRow - 1, 17).getValues();
    for (let i = 0; i < values.length; i++) {
      const r = values[i];
      if (formulas[i][0]) r[15] = formulas[i][0];
      if (String(r[1]) === String(shipmentId)) {
        if (formulas[i][0]) existingLinkMap[String(r[0])] = formulas[i][0];
      } else {
        keptRows.push(r);
      }
    }
  }

  for (let j = 0; j < itemsArr.length; j++) {
    const it = itemsArr[j];
    const row = formatItemSheetRow(ss, it, shipFolderUrl);
    if (existingLinkMap[String(it.keyId)]) {
      row[15] = existingLinkMap[String(it.keyId)];
    }
    keptRows.push(row);
  }

  if (lastRow >= 2) {
    sheet.getRange(2, 1, lastRow - 1, 17).clearContent();
  }
  if (keptRows.length > 0) {
    sheet.getRange(2, 1, keptRows.length, 17).setValues(keptRows);
  }
}

// ======================= GOOGLE DRIVE FOLDER HELPERS =======================

function resolveFolderChain(rootFolder, pathStr) {
  let cur = rootFolder;
  let first = null;
  if (pathStr && String(pathStr).trim() !== "") {
    const parts = String(pathStr).split("/").map(function(p) { return p.trim(); }).filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      cur = getOrCreateSubFolder(cur, sanitizeName(parts[i]));
      if (i === 0) first = cur;
    }
  }
  return { leafFolder: cur, firstFolder: first || rootFolder };
}

function getOrCreateSubFolder(parentFolder, name) {
  const iter = parentFolder.getFoldersByName(name);
  return iter.hasNext() ? iter.next() : parentFolder.createFolder(name);
}

function upsertFile(folder, fileName, blob) {
  const existing = folder.getFilesByName(fileName);
  while (existing.hasNext()) {
    existing.next().setTrashed(true);
  }
  return folder.createFile(blob);
}

function scanCratesInFolder(folder, batchName, results, depthLeft) {
  if (depthLeft < 0 || results.length >= 150) return;
  const subFolders = folder.getFolders();
  while (subFolders.hasNext() && results.length < 150) {
    const sf = subFolders.next();
    const jsonIter = sf.getFilesByName("du_lieu_kien_hang.json");
    if (jsonIter.hasNext()) {
      const jf = jsonIter.next();
      results.push({
        folderId: sf.getId(),
        folderName: sf.getName(),
        folderUrl: sf.getUrl(),
        batchGroup: batchName || "",
        jsonFileId: jf.getId(),
        updatedAt: jf.getLastUpdated().toISOString()
      });
    } else if (depthLeft > 0) {
      const nextPrefix = batchName ? (batchName + "/" + sf.getName()) : sf.getName();
      scanCratesInFolder(sf, nextPrefix, results, depthLeft - 1);
    }
  }
}

function sanitizeName(str) {
  return String(str || "ITEM").replace(/[\\/:*?"<>|]/g, "-").trim() || "ITEM";
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
