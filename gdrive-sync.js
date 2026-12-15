/**
 * Google Drive Direct Folder Tree Synchronizer (v2 - Team Sync, Smart Delta Sync & Auto-Retry)
 * Pre-configured for target folder: https://drive.google.com/drive/folders/1jphKc4fBj88SJUOCrOHgcwEF-wK4m8BR
 */

(function () {
  const DEFAULT_FOLDER_ID = "1jphKc4fBj88SJUOCrOHgcwEF-wK4m8BR";
  const DEFAULT_FOLDER_URL = "https://drive.google.com/drive/folders/1jphKc4fBj88SJUOCrOHgcwEF-wK4m8BR";
  const SETTING_KEY = "gdriveConfig";

  let config = {
    scriptUrl: "",
    folderId: DEFAULT_FOLDER_ID,
    folderName: "Xuất Hàng",
    autoUpload: true
  };

  const uploadQueue = [];
  let isProcessingQueue = false;
  let statusCallback = null;
  let itemSyncedCallback = null;

  function onStatusChange(cb) {
    statusCallback = cb;
  }

  function onItemSynced(cb) {
    itemSyncedCallback = cb;
  }

  function emitStatus(stateObj) {
    if (typeof statusCallback === "function") {
      statusCallback(stateObj);
    }
  }

  function extractFolderId(input) {
    const str = String(input || "").trim();
    if (!str) return DEFAULT_FOLDER_ID;
    const match = str.match(/\/folders\/([a-zA-Z0-9_-]+)/);
    if (match && match[1]) return match[1];
    const idMatch = str.match(/^[a-zA-Z0-9_-]{15,}$/);
    if (idMatch) return str;
    return DEFAULT_FOLDER_ID;
  }

  async function loadConfig() {
    if (window.StorageDB) {
      const saved = await window.StorageDB.getSetting(SETTING_KEY, null);
      if (saved && typeof saved === "object") {
        config = Object.assign({}, config, saved);
        if (!config.folderId) config.folderId = DEFAULT_FOLDER_ID;
      }
    }
    return config;
  }

  async function saveConfig(partial) {
    config = Object.assign({}, config, partial || {});
    config.folderId = extractFolderId(config.folderId);
    config.scriptUrl = String(config.scriptUrl || "").trim();
    if (window.StorageDB) {
      await window.StorageDB.setSetting(SETTING_KEY, config);
    }
    return config;
  }

  function getConfig() {
    return Object.assign({}, config);
  }

  function isConfigured() {
    return Boolean(config.scriptUrl && config.scriptUrl.startsWith("https://script.google.com/"));
  }

  function dataUrlToBase64(dataUrl) {
    const idx = String(dataUrl || "").indexOf(",");
    return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
  }

  async function postToBridge(payload) {
    if (!isConfigured()) {
      throw new Error("Chưa dán đường link Web App Google Apps Script.");
    }
    const reqBody = Object.assign({ rootFolderId: config.folderId || DEFAULT_FOLDER_ID }, payload);

    const res = await fetch(config.scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(reqBody)
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} từ Google Apps Script`);
    }

    const json = await res.json();
    if (!json || !json.ok) {
      throw new Error((json && json.error) || "Lỗi từ Google Drive Bridge");
    }
    return json;
  }

  async function testConnection(tempScriptUrl, tempFolderInput) {
    const url = String(tempScriptUrl || config.scriptUrl || "").trim();
    const fid = extractFolderId(tempFolderInput || config.folderId);
    if (!url.startsWith("https://script.google.com/")) {
      throw new Error("URL Web App phải bắt đầu bằng https://script.google.com/macros/s/.../exec");
    }

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "ping", rootFolderId: fid })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || !data.ok) {
      throw new Error((data && data.error) || "Không truy cập được thư mục Google Drive.");
    }

    await saveConfig({
      scriptUrl: url,
      folderId: fid,
      folderName: data.folderName || "Xuất Hàng"
    });
    return data;
  }

  async function buildItemFilesPayload(shipment, item) {
    const files = [];
    const photos = item.photos || [];
    for (let i = 0; i < photos.length; i++) {
      files.push({
        name: `anh_${String(i + 1).padStart(2, "0")}.jpg`,
        mimeType: "image/jpeg",
        base64: dataUrlToBase64(photos[i].dataUrl)
      });
    }

    const bcDataUrl = window.BarcodeEngine.renderBarcodeToDataURL(item, shipment, shipment.labelDesign);
    files.push({
      name: `barcode_${item.folderId}.png`,
      mimeType: "image/png",
      base64: dataUrlToBase64(bcDataUrl)
    });

    files.push({
      name: `thong_tin_${item.folderId}.txt`,
      mimeType: "text/plain;charset=utf-8",
      text: window.ReportExporter.buildItemInfoTxt(item, shipment)
    });

    return files;
  }

  function buildOverviewFilesPayload(shipment) {
    const files = [];
    const photos = shipment.overviewPhotos || [];
    for (let i = 0; i < photos.length; i++) {
      files.push({
        name: `kien_${String(i + 1).padStart(2, "0")}.jpg`,
        mimeType: "image/jpeg",
        base64: dataUrlToBase64(photos[i].dataUrl)
      });
    }
    return files;
  }

  async function uploadSingleItem(shipment, item) {
    const batchName = window.ReportExporter.getBatchFolderName(shipment);
    const shipRootName = window.ReportExporter.getShipmentRootName(shipment);
    const subFolderName = window.ReportExporter.getItemFolderName(item, shipment.folderNaming);
    const files = await buildItemFilesPayload(shipment, item);

    const resp = await postToBridge({
      action: "upload_batch",
      batchFolderName: batchName,
      shipmentFolderId: shipment.driveShipmentFolderId || "",
      shipmentFolderName: shipRootName,
      subFolderName,
      files
    });

    if (resp.shipmentFolderId) {
      shipment.driveShipmentFolderId = resp.shipmentFolderId;
      shipment.driveShipmentFolderUrl = resp.shipmentFolderUrl;
    }
    item.driveSynced = true;
    return resp;
  }

  async function uploadOverview(shipment) {
    const files = buildOverviewFilesPayload(shipment);
    if (!files.length) return null;
    const batchName = window.ReportExporter.getBatchFolderName(shipment);
    const shipRootName = window.ReportExporter.getShipmentRootName(shipment);
    const resp = await postToBridge({
      action: "upload_batch",
      batchFolderName: batchName,
      shipmentFolderId: shipment.driveShipmentFolderId || "",
      shipmentFolderName: shipRootName,
      subFolderName: "0000_TONG_QUAN_KIEN",
      files
    });
    if (resp.shipmentFolderId) {
      shipment.driveShipmentFolderId = resp.shipmentFolderId;
      shipment.driveShipmentFolderUrl = resp.shipmentFolderUrl;
    }
    shipment.overviewDriveSynced = true;
    return resp;
  }

  function enqueueAutoUpload(shipment, targetItemOrNull) {
    if (!isConfigured() || !config.autoUpload) return;
    const key = targetItemOrNull ? `${shipment.id}::${targetItemOrNull.id}` : `${shipment.id}::__OVERVIEW__`;

    const existingIdx = uploadQueue.findIndex((q) => q.key === key);
    if (existingIdx >= 0) {
      uploadQueue[existingIdx] = { key, shipmentId: shipment.id, itemId: targetItemOrNull ? targetItemOrNull.id : null, retries: 0 };
    } else {
      uploadQueue.push({ key, shipmentId: shipment.id, itemId: targetItemOrNull ? targetItemOrNull.id : null, retries: 0 });
    }

    processQueue();
  }

  async function processQueue() {
    if (isProcessingQueue || !uploadQueue.length) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      emitStatus({ state: "error", text: `Chờ Wi-Fi (${uploadQueue.length} mục chờ)` });
      return;
    }
    isProcessingQueue = true;

    while (uploadQueue.length > 0) {
      const task = uploadQueue[0];
      const ship = window.AppCurrentShipmentGetter && window.AppCurrentShipmentGetter(task.shipmentId)
        ? window.AppCurrentShipmentGetter(task.shipmentId)
        : (await window.StorageDB.getShipmentById(task.shipmentId));

      if (!ship) {
        uploadQueue.shift();
        continue;
      }

      const item = task.itemId ? (ship.items || []).find((i) => i.id === task.itemId) : null;
      const label = item ? `#${item.folderId}` : "0000_TONG_QUAN";

      emitStatus({
        state: "uploading",
        text: `Đang tải Drive (${label})...`,
        remaining: uploadQueue.length - 1
      });

      try {
        if (item) {
          await uploadSingleItem(ship, item);
        } else {
          await uploadOverview(ship);
        }
        uploadQueue.shift();
        if (window.StorageDB) {
          await window.StorageDB.saveShipment(ship);
        }
        if (typeof itemSyncedCallback === "function") {
          itemSyncedCallback(ship.id, item ? item.id : null);
        }
        emitStatus({
          state: "connected",
          text: uploadQueue.length > 0 ? `Còn ${uploadQueue.length} mục...` : `Drive đã lưu ${label} ✓`,
          url: ship.driveShipmentFolderUrl || DEFAULT_FOLDER_URL
        });
      } catch (err) {
        task.retries = (task.retries || 0) + 1;
        if (task.retries >= 3) {
          // Leave item.driveSynced = false so Smart Delta Sync catches it later!
          uploadQueue.shift();
        }
        emitStatus({
          state: "error",
          text: `Mạng chập chờn (${label}) - Bấm Lưu Drive để đẩy bù`,
          error: err.message
        });
        break; // Pause queue until next trigger or Wi-Fi reconnect
      }
    }

    isProcessingQueue = false;
  }

  // Auto-resume queue as soon as warehouse Wi-Fi reconnects!
  if (typeof window !== "undefined") {
    window.addEventListener("online", () => {
      if (uploadQueue.length > 0) {
        processQueue();
      }
    });
  }

  /**
   * Smart Delta Sync (or Full Sync if forceAll = true):
   * Only uploads changed/unsynced item folders + refreshes root CSV/HTML/JSON!
   */
  async function syncFullShipmentToDrive(shipment, onProgress, summaryCsvText = "", forceAll = false) {
    const batchName = window.ReportExporter.getBatchFolderName(shipment);
    const shipRootName = window.ReportExporter.getShipmentRootName(shipment);

    const ensured = await postToBridge({
      action: "ensure_shipment",
      batchFolderName: batchName,
      shipmentFolderName: shipRootName,
      summaryCsvText: summaryCsvText || ""
    });
    shipment.driveShipmentFolderId = ensured.shipmentFolderId;
    shipment.driveShipmentFolderUrl = ensured.shipmentFolderUrl;

    const allItems = shipment.items || [];
    const itemsToSync = forceAll
      ? allItems
      : allItems.filter((it) => it.driveSynced !== true);

    const needOverview = forceAll || !shipment.overviewDriveSynced;
    const totalSteps = itemsToSync.length + (needOverview ? 1 : 0) + 1;
    let step = 0;

    if (needOverview) {
      step++;
      if (onProgress) onProgress(step, totalSteps, "0000_TONG_QUAN_KIEN");
      const ovFiles = buildOverviewFilesPayload(shipment);
      await postToBridge({
        action: "upload_batch",
        shipmentFolderId: ensured.shipmentFolderId,
        subFolderName: "0000_TONG_QUAN_KIEN",
        files: ovFiles.length > 0 ? ovFiles : [{
          name: "README.txt",
          mimeType: "text/plain;charset=utf-8",
          text: "Thư mục lưu ảnh tổng quan kiện hàng.\r\n"
        }]
      });
      shipment.overviewDriveSynced = true;
    }

    for (let i = 0; i < itemsToSync.length; i++) {
      const item = itemsToSync[i];
      const subName = window.ReportExporter.getItemFolderName(item, shipment.folderNaming);
      step++;
      if (onProgress) onProgress(step, totalSteps, subName);

      const files = await buildItemFilesPayload(shipment, item);
      await postToBridge({
        action: "upload_batch",
        shipmentFolderId: ensured.shipmentFolderId,
        subFolderName: subName,
        files
      });
      item.driveSynced = true;
    }

    step++;
    if (onProgress) onProgress(step, totalSteps, "Hồ sơ & Bảng kê tổng");
    shipment.lastDriveSyncAt = Date.now();

    const rootFiles = [
      {
        name: "BANG_KE_XUAT_HANG.csv",
        mimeType: "text/csv;charset=utf-8",
        text: window.ReportExporter.buildPackingListCSV(shipment)
      },
      {
        name: "BIEN_BAN_BAN_GIAO.html",
        mimeType: "text/html;charset=utf-8",
        text: window.ReportExporter.buildHandoverHTML(shipment)
      },
      {
        name: "du_lieu_kien_hang.json",
        mimeType: "application/json;charset=utf-8",
        text: JSON.stringify(shipment, null, 2)
      }
    ];
    if (window.BarcodeEngine && window.BarcodeEngine.renderShipmentMasterBarcodeDataURL) {
      const masterBc = window.BarcodeEngine.renderShipmentMasterBarcodeDataURL(shipment);
      rootFiles.push({
        name: `barcode_kien_${window.ReportExporter.sanitizeWinName(shipment.code, "KIEN")}.png`,
        mimeType: "image/png",
        base64: dataUrlToBase64(masterBc)
      });
    }
    await postToBridge({
      action: "upload_batch",
      shipmentFolderId: ensured.shipmentFolderId,
      subFolderName: "",
      files: rootFiles
    });

    if (window.StorageDB) {
      await window.StorageDB.saveShipment(shipment);
    }

    return {
      folderName: batchName ? `${batchName}/${shipRootName}` : shipRootName,
      folderUrl: ensured.shipmentFolderUrl,
      batchFolderUrl: ensured.batchFolderUrl || ensured.shipmentFolderUrl,
      uploadedItemsCount: itemsToSync.length
    };
  }

  /**
   * Lazy-loads each crate one by one from IndexedDB to prevent RAM overflow!
   */
  async function syncMultipleShipmentsToDrive(shipmentSummariesOrFull, onCrateProgress) {
    const summaryCsv = window.ReportExporter.buildMultiShipmentsSummaryCSV(shipmentSummariesOrFull);
    let lastUrl = DEFAULT_FOLDER_URL;

    for (let i = 0; i < shipmentSummariesOrFull.length; i++) {
      const entry = shipmentSummariesOrFull[i];
      const fullShip = Array.isArray(entry.items)
        ? entry
        : (window.AppCurrentShipmentGetter && window.AppCurrentShipmentGetter(entry.id))
          || (await window.StorageDB.getShipmentById(entry.id));

      if (!fullShip) continue;

      const res = await syncFullShipmentToDrive(
        fullShip,
        (step, total, subLabel) => {
          if (onCrateProgress) {
            onCrateProgress(i + 1, shipmentSummariesOrFull.length, fullShip.code, step, total, subLabel);
          }
        },
        i === shipmentSummariesOrFull.length - 1 ? summaryCsv : "",
        false
      );
      lastUrl = res.batchFolderUrl || res.folderUrl || lastUrl;
    }
    return lastUrl;
  }

  /**
   * TEAM COLLABORATION: List crates uploaded by teammates on Google Drive
   */
  async function listRemoteCrates() {
    const resp = await postToBridge({ action: "list_crates" });
    return resp.crates || [];
  }

  /**
   * TEAM COLLABORATION: Pull a teammate's crate from Google Drive into local app
   */
  async function pullRemoteCrate(jsonFileId) {
    const resp = await postToBridge({ action: "pull_crate", jsonFileId });
    if (!resp.shipmentJson) throw new Error("File dữ liệu kiện hàng rỗng.");
    const ship = JSON.parse(resp.shipmentJson);
    if (!ship || !ship.code) throw new Error("Dữ liệu kiện hàng không hợp lệ.");
    // Mark all existing items as already synced on Drive
    (ship.items || []).forEach((it) => { it.driveSynced = true; });
    ship.overviewDriveSynced = true;
    return ship;
  }

  function getBridgeSourceCode(customFolderId) {
    const fid = extractFolderId(customFolderId || config.folderId || DEFAULT_FOLDER_ID);
    return `const DEFAULT_ROOT_FOLDER_ID = "${fid}";

function doGet(e) {
  return jsonResponse({ ok: true, defaultFolderId: DEFAULT_ROOT_FOLDER_ID });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(28000);
  try {
    const body = JSON.parse(e.postData.contents);
    const action = body.action || "ping";
    const rootFolder = DriveApp.getFolderById((body.rootFolderId || DEFAULT_ROOT_FOLDER_ID).trim());

    if (action === "ping") {
      return jsonResponse({ ok: true, folderId: rootFolder.getId(), folderName: rootFolder.getName(), folderUrl: rootFolder.getUrl() });
    }
    if (action === "ensure_shipment") {
      var resChain = resolveChain(rootFolder, body.batchFolderName || "");
      var parentF = resChain.leaf;
      var dateF = resChain.first || rootFolder;
      if (body.summaryCsvText) {
        upsertFile(dateF, "TONG_HOP_CAC_XE_TRONG_NGAY.csv", Utilities.newBlob(String(body.summaryCsvText), "text/csv;charset=utf-8", "TONG_HOP_CAC_XE_TRONG_NGAY.csv"));
      }
      const shipFolder = getOrCreateSubFolder(parentF, sanitizeName(body.shipmentFolderName || "XE-KIEN-01"));
      return jsonResponse({ ok: true, batchFolderUrl: dateF.getUrl(), shipmentFolderId: shipFolder.getId(), shipmentFolderName: shipFolder.getName(), shipmentFolderUrl: shipFolder.getUrl() });
    }
    if (action === "upload_batch") {
      var pFolder = resolveChain(rootFolder, body.batchFolderName || "").leaf;
      const shipFolder = body.shipmentFolderId
        ? DriveApp.getFolderById(body.shipmentFolderId)
        : getOrCreateSubFolder(pFolder, sanitizeName(body.shipmentFolderName || "XE-KIEN-01"));
      const targetFolder = (body.subFolderName && String(body.subFolderName).trim() !== "")
        ? getOrCreateSubFolder(shipFolder, sanitizeName(body.subFolderName))
        : shipFolder;

      const files = body.files || [];
      for (var i = 0; i < files.length; i++) {
        var f = files[i];
        var fname = sanitizeName(f.name || ("file_" + (i + 1)));
        var mime = f.mimeType || "application/octet-stream";
        var blob = f.base64
          ? Utilities.newBlob(Utilities.base64Decode(f.base64), mime, fname)
          : Utilities.newBlob(String(f.text || ""), mime, fname);
        upsertFile(targetFolder, fname, blob);
      }
      return jsonResponse({ ok: true, shipmentFolderId: shipFolder.getId(), shipmentFolderUrl: shipFolder.getUrl(), targetFolderUrl: targetFolder.getUrl() });
    }
    if (action === "list_crates") {
      var crates = [];
      scanCrates(rootFolder, "", crates, 3);
      return jsonResponse({ ok: true, crates: crates });
    }
    if (action === "pull_crate") {
      var jf = DriveApp.getFileById(body.jsonFileId);
      return jsonResponse({ ok: true, shipmentJson: jf.getBlob().getDataAsString("UTF-8") });
    }
    return jsonResponse({ ok: false, error: "Invalid action" });
  } catch (err) {
    return jsonResponse({ ok: false, error: err && err.message ? err.message : String(err) });
  } finally {
    lock.releaseLock();
  }
}

function scanCrates(folder, batchName, results, depth) {
  if (depth < 0 || results.length >= 150) return;
  var subs = folder.getFolders();
  while (subs.hasNext() && results.length < 150) {
    var sf = subs.next();
    var ji = sf.getFilesByName("du_lieu_kien_hang.json");
    if (ji.hasNext()) {
      var f = ji.next();
      results.push({ folderId: sf.getId(), folderName: sf.getName(), folderUrl: sf.getUrl(), batchGroup: batchName || "", jsonFileId: f.getId(), updatedAt: f.getLastUpdated().toISOString() });
    } else if (depth > 0) {
      var nextP = batchName ? (batchName + "/" + sf.getName()) : sf.getName();
      scanCrates(sf, nextP, results, depth - 1);
    }
  }
}
function resolveChain(rootF, pathStr) {
  var cur = rootF, first = null;
  if (pathStr && String(pathStr).trim() !== "") {
    var parts = String(pathStr).split("/");
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (!p) continue;
      cur = getOrCreateSubFolder(cur, sanitizeName(p));
      if (!first) first = cur;
    }
  }
  return { leaf: cur, first: first || rootF };
}
function getOrCreateSubFolder(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}
function upsertFile(folder, name, blob) {
  var it = folder.getFilesByName(name);
  while (it.hasNext()) it.next().setTrashed(true);
  return folder.createFile(blob);
}
function sanitizeName(s) {
  return String(s || "ITEM").replace(/[\\\\/:*?"<>|]/g, "-").trim() || "ITEM";
}
function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}`;
  }

  window.GDriveSync = {
    DEFAULT_FOLDER_ID,
    DEFAULT_FOLDER_URL,
    extractFolderId,
    loadConfig,
    saveConfig,
    getConfig,
    isConfigured,
    onStatusChange,
    onItemSynced,
    testConnection,
    enqueueAutoUpload,
    syncFullShipmentToDrive,
    syncMultipleShipmentsToDrive,
    listRemoteCrates,
    pullRemoteCrate,
    getBridgeSourceCode
  };
})();
