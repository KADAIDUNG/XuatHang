/**
 * ============================================================================
 * CẦU NỐI GOOGLE DRIVE CHO ỨNG DỤNG XUẤT HÀNG PRO (Google Apps Script)
 * Thư mục gốc mặc định: https://drive.google.com/drive/folders/1jphKc4fBj88SJUOCrOHgcwEF-wK4m8BR
 * ============================================================================
 * HƯỚNG DẪN CÀI ĐẶT 1 LẦN DUY NHẤT (Chỉ mất 1 phút):
 * 1. Truy cập https://script.google.com -> Nhấn "Dự án mới" (New project).
 * 2. Xóa đoạn mã mặc định, dán toàn bộ nội dung file này vào -> Nhấn Lưu (Ctrl+S).
 * 3. Ở góc trên bên phải, nhấn "Triển khai" (Deploy) -> "Tùy chọn triển khai mới" (New deployment).
 * 4. Nhấn biểu tượng bánh răng -> Chọn loại: "Ứng dụng web" (Web app):
 *    - Thực thi dưới dạng (Execute as): "Tôi" (Me)
 *    - Ai có quyền truy cập (Who has access): "Bất kỳ ai" (Anyone)
 * 5. Nhấn "Triển khai" (Deploy) -> Cấp quyền truy cập Google Drive -> Copy đường URL Web App
 *    (có dạng https://script.google.com/macros/s/...../exec) dán vào ứng dụng Xuất Hàng Pro!
 * ============================================================================
 */

const DEFAULT_ROOT_FOLDER_ID = "1jphKc4fBj88SJUOCrOHgcwEF-wK4m8BR";

function doGet(e) {
  return jsonResponse({
    ok: true,
    service: "XuatHangPro Google Drive Bridge",
    defaultFolderId: DEFAULT_ROOT_FOLDER_ID,
    folderUrl: "https://drive.google.com/drive/folders/" + DEFAULT_ROOT_FOLDER_ID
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
    const rootFolder = DriveApp.getFolderById(rootFolderId);

    // 1. Kiểm tra kết nối tới thư mục gốc trên Google Drive
    if (action === "ping") {
      return jsonResponse({
        ok: true,
        folderId: rootFolder.getId(),
        folderName: rootFolder.getName(),
        folderUrl: rootFolder.getUrl()
      });
    }

    // 2. Tạo hoặc lấy thư mục gốc của Xe/Kiện theo chuỗi phân cấp (VD: 2026-12-15/Cong-trinh-S2/Xe-S2_Kien-01)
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
      return jsonResponse({
        ok: true,
        batchFolderId: dateFolder.getId(),
        batchFolderUrl: dateFolder.getUrl(),
        shipmentFolderId: shipFolder.getId(),
        shipmentFolderName: shipFolder.getName(),
        shipmentFolderUrl: shipFolder.getUrl()
      });
    }

    // 3. Đẩy 1 lô file vào thư mục con của vật tư (VD: 0001/anh_01.jpg, barcode_0001.png, thong_tin_0001.txt)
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
      const savedFiles = [];

      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const fileName = sanitizeFileName(f.name || ("file_" + (i + 1)));
        const mimeType = f.mimeType || "application/octet-stream";

        let blob;
        if (f.base64) {
          const bytes = Utilities.base64Decode(f.base64);
          blob = Utilities.newBlob(bytes, mimeType, fileName);
        } else {
          blob = Utilities.newBlob(String(f.text || ""), mimeType, fileName);
        }

        const saved = upsertFile(targetFolder, fileName, blob);
        savedFiles.push({
          name: saved.getName(),
          id: saved.getId()
        });
      }

      return jsonResponse({
        ok: true,
        shipmentFolderId: shipFolder.getId(),
        shipmentFolderUrl: shipFolder.getUrl(),
        targetFolderId: targetFolder.getId(),
        targetFolderUrl: targetFolder.getUrl(),
        savedCount: savedFiles.length,
        files: savedFiles
      });
    }

    // 4. [TEAM SYNC] Liệt kê các kiện hàng đồng nghiệp đã đẩy lên Google Drive
    if (action === "list_crates") {
      const crates = [];
      scanCratesInFolder(rootFolder, "", crates, 3);
      return jsonResponse({ ok: true, crates: crates });
    }

    // 5. [TEAM SYNC] Kéo dữ liệu 1 kiện hàng từ Google Drive về máy để kiểm tra / chụp tiếp
    if (action === "pull_crate") {
      if (!body.jsonFileId) {
        return jsonResponse({ ok: false, error: "Thiếu jsonFileId của kiện hàng." });
      }
      const file = DriveApp.getFileById(body.jsonFileId);
      const content = file.getBlob().getDataAsString("UTF-8");
      return jsonResponse({ ok: true, shipmentJson: content });
    }

    return jsonResponse({ ok: false, error: "Action không hợp lệ: " + action });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  } finally {
    lock.releaseLock();
  }
}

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
  if (iter.hasNext()) {
    return iter.next();
  }
  return parentFolder.createFolder(name);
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

function upsertFile(folder, fileName, blob) {
  const existing = folder.getFilesByName(fileName);
  while (existing.hasNext()) {
    const oldFile = existing.next();
    oldFile.setTrashed(true);
  }
  return folder.createFile(blob);
}

function sanitizeName(str) {
  return String(str || "FOLDER")
    .replace(/[\\/:*?"<>|]/g, "-")
    .trim() || "FOLDER";
}

function sanitizeFileName(str) {
  return String(str || "file.dat")
    .replace(/[\\/:*?"<>|]/g, "-")
    .trim() || "file.dat";
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
