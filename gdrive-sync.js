/**
 * Dual Google Drive (Images & Barcodes) + Google Sheets (Database & Dashboard) Synchronizer
 * - Default Drive Folder : https://drive.google.com/drive/folders/1jphKc4fBj88SJUOCrOHgcwEF-wK4m8BR
 * - Default Google Sheet : https://docs.google.com/spreadsheets/d/1yoXpUBKMZ3RJEj4KVnJut3kskn_jGNSVOkLQ9eacqeU/edit
 */

(function () {
  const DEFAULT_FOLDER_ID = "1jphKc4fBj88SJUOCrOHgcwEF-wK4m8BR";
  const DEFAULT_FOLDER_URL = "https://drive.google.com/drive/folders/1jphKc4fBj88SJUOCrOHgcwEF-wK4m8BR";
  const DEFAULT_SPREADSHEET_ID = "1yoXpUBKMZ3RJEj4KVnJut3kskn_jGNSVOkLQ9eacqeU";
  const DEFAULT_SPREADSHEET_URL = "https://docs.google.com/spreadsheets/d/1yoXpUBKMZ3RJEj4KVnJut3kskn_jGNSVOkLQ9eacqeU/edit";
  const DEFAULT_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbxhekiTJ0_fskOdQtxxxRjSTgyDTpOIKYcNURiuvLPqVaXWy6v3VdNkuIaFR1mtfka-/exec";
  const LIVE_APP_BASE_URL = "https://kadaidung.github.io/XuatHang/";
  const SETTING_KEY = "gdriveConfig";

  let config = {
    scriptUrl: DEFAULT_SCRIPT_URL,
    folderId: DEFAULT_FOLDER_ID,
    folderName: "Xuất Hàng",
    spreadsheetId: DEFAULT_SPREADSHEET_ID,
    sheetTitle: "Xuất Hàng",
    autoUpload: true
  };
  let justConnectedViaUrl = false;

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

  function extractSpreadsheetId(input) {
    const str = String(input || "").trim();
    if (!str) return DEFAULT_SPREADSHEET_ID;
    const match = str.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    if (match && match[1]) return match[1];
    const idMatch = str.match(/^[a-zA-Z0-9_-]{15,}$/);
    if (idMatch) return str;
    return DEFAULT_SPREADSHEET_ID;
  }

  async function loadConfig() {
    if (window.StorageDB) {
      const saved = await window.StorageDB.getSetting(SETTING_KEY, null);
      if (saved && typeof saved === "object") {
        config = Object.assign({}, config, saved);
        if (!config.folderId) config.folderId = DEFAULT_FOLDER_ID;
        if (!config.spreadsheetId) config.spreadsheetId = DEFAULT_SPREADSHEET_ID;
        if (!config.scriptUrl && DEFAULT_SCRIPT_URL) config.scriptUrl = DEFAULT_SCRIPT_URL;
      }
    }

    // Auto-import Bridge URL from QR / Shareable Link (?bridge=https://script.google.com/macros/s/.../exec)
    if (typeof window !== "undefined" && window.location && window.location.search) {
      try {
        const params = new URLSearchParams(window.location.search);
        const bridgeParam = (params.get("bridge") || "").trim();
        if (bridgeParam && bridgeParam.startsWith("https://script.google.com/")) {
          config.scriptUrl = bridgeParam;
          justConnectedViaUrl = true;
          if (window.StorageDB) {
            await window.StorageDB.setSetting(SETTING_KEY, config);
          }
          params.delete("bridge");
          const cleanQuery = params.toString();
          const cleanUrl = window.location.pathname + (cleanQuery ? `?${cleanQuery}` : "") + (window.location.hash || "");
          window.history.replaceState({}, document.title, cleanUrl);
        }
      } catch (_) {}
    }

    return config;
  }

  function consumeJustConnectedViaUrl() {
    const val = justConnectedViaUrl;
    justConnectedViaUrl = false;
    return val;
  }

  function buildShareableMobileLink(customScriptUrl) {
    const sUrl = String(customScriptUrl || config.scriptUrl || "").trim();
    if (!sUrl.startsWith("https://script.google.com/")) return "";
    return `${LIVE_APP_BASE_URL}?bridge=${encodeURIComponent(sUrl)}`;
  }

  async function saveConfig(partial) {
    config = Object.assign({}, config, partial || {});
    config.folderId = extractFolderId(config.folderId);
    config.spreadsheetId = extractSpreadsheetId(config.spreadsheetId);
    config.scriptUrl = String(config.scriptUrl || "").trim() || DEFAULT_SCRIPT_URL;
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

  function buildSheetMeta(shipment) {
    const items = shipment.items || [];
    const pCnt = items.filter((i) => i.photos && i.photos.length > 0).length;
    const issueCnt = items.filter((i) => i.status === "issue").length;
    const totalQty = items.reduce((acc, i) => {
      const q = (i.actualQty !== undefined && i.actualQty !== "") ? Number(i.actualQty) : (Number(i.qty) || 0);
      return acc + (Number.isFinite(q) ? q : 0);
    }, 0);
    const gInfo = window.ReportExporter.getProjectOrNoteDisplay(shipment);
    const groupLabel = gInfo.hasProject ? gInfo.label : `Ghi chú: ${gInfo.label}`;
    const isDone = items.length > 0 && pCnt === items.length && issueCnt === 0;

    const vehiclePayloads = window.BarcodeEngine.buildVehicleBarcodePayloads(shipment, shipment.labelDesign);

    return {
      id: shipment.id,
      date: shipment.date || "",
      groupLabel,
      shipmentNote: shipment.shipmentNote || "",
      vehicle: shipment.vehicle || "",
      code: shipment.code || "",
      itemCount: items.length,
      photographedCount: pCnt,
      totalQty,
      statusText: shipment.isLocked ? "Đã khóa niêm phong" : (isDone ? "Hoàn tất" : "Đang đóng gói"),
      staff: shipment.staff || "",
      vehicleBarcodePayload: vehiclePayloads.code128Payload
    };
  }

  function buildSheetItemRow(shipment, item) {
    const gInfo = window.ReportExporter.getProjectOrNoteDisplay(shipment);
    const groupLabel = gInfo.hasProject ? gInfo.label : `Ghi chú: ${gInfo.label}`;
    const actual = (item.actualQty !== undefined && item.actualQty !== "") ? Number(item.actualQty) : (Number(item.qty) || 0);
    const qcMap = { ok: "ĐẠT", issue: "THIẾU/LỖI", pending: "CHỜ KIỂM" };
    const photos = item.photos || [];
    const p0 = photos[0] || null;
    const auditParts = [];
    if (p0 && p0.capturedBy) auditParts.push(`NV: ${p0.capturedBy}`);
    else if (shipment.staff) auditParts.push(`NV: ${shipment.staff}`);
    if (p0 && p0.capturedAt) auditParts.push(`Lúc: ${p0.capturedAt}`);
    if (item.note) auditParts.push(`Ghi chú: ${item.note}`);

    return {
      keyId: `${shipment.id}::${item.id}`,
      shipmentId: shipment.id,
      date: shipment.date || "",
      groupLabel,
      vehicle: shipment.vehicle || "",
      crateCode: shipment.code || "",
      folderId: item.folderId || "0001",
      code: item.code || "",
      name: item.name || "",
      spec: item.spec || "",
      qty: Number(item.qty) || 0,
      actualQty: Number.isFinite(actual) ? actual : 0,
      unit: item.unit || "cái",
      qcText: qcMap[item.status] || "CHỜ KIỂM",
      photoCount: photos.length,
      auditNote: auditParts.join(" | ")
    };
  }

  async function postToBridge(payload) {
    if (!isConfigured()) {
      throw new Error("Chưa dán đường link Web App Google Apps Script.");
    }
    const reqBody = Object.assign({
      rootFolderId: config.folderId || DEFAULT_FOLDER_ID,
      spreadsheetId: config.spreadsheetId || DEFAULT_SPREADSHEET_ID
    }, payload);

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
      throw new Error((json && json.error) || "Lỗi từ Google Drive & Sheets Bridge");
    }
    return json;
  }

  async function testConnection(tempScriptUrl, tempFolderInput, tempSheetInput) {
    const url = String(tempScriptUrl || config.scriptUrl || "").trim();
    const fid = extractFolderId(tempFolderInput || config.folderId);
    const sid = extractSpreadsheetId(tempSheetInput || config.spreadsheetId);
    if (!url.startsWith("https://script.google.com/")) {
      throw new Error("URL Web App phải bắt đầu bằng https://script.google.com/macros/s/.../exec");
    }

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "ping", rootFolderId: fid, spreadsheetId: sid })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || !data.ok) {
      throw new Error((data && data.error) || "Không truy cập được Google Drive / Google Sheet.");
    }

    await saveConfig({
      scriptUrl: url,
      folderId: fid,
      folderName: data.folderName || "Xuất Hàng",
      spreadsheetId: sid,
      sheetTitle: data.sheetTitle || "Xuất Hàng"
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

    // NO per-item barcode image! (1 Vehicle = 1 Master Barcode at vehicle root folder)
    files.push({
      name: `thong_tin_${item.folderId}.txt`,
      mimeType: "text/plain;charset=utf-8",
      text: window.ReportExporter.buildItemInfoTxt(item, shipment)
    });

    return files;
  }

  function buildVehicleMasterBarcodeFile(shipment) {
    const masterBc = window.BarcodeEngine.renderShipmentMasterBarcodeDataURL(shipment);
    return {
      name: window.BarcodeEngine.getVehicleBarcodeFilename(shipment),
      mimeType: "image/png",
      base64: dataUrlToBase64(masterBc)
    };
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

  function queueTaskKey(key, shipmentId, itemIdOrNull) {
    const existingIdx = uploadQueue.findIndex((q) => q.key === key);
    if (existingIdx >= 0) {
      uploadQueue[existingIdx] = { key, shipmentId, itemId: itemIdOrNull, retries: 0 };
    } else {
      uploadQueue.push({ key, shipmentId, itemId: itemIdOrNull, retries: 0 });
    }
  }

  async function uploadSingleItem(shipment, item) {
    const batchName = window.ReportExporter.getBatchFolderName(shipment);
    const shipRootName = window.ReportExporter.getShipmentRootName(shipment);
    const subFolderName = window.ReportExporter.getItemFolderName(item, shipment.folderNaming);
    const snapSig = window.StorageDB.computeItemSyncSignature(shipment, item);
    const files = await buildItemFilesPayload(shipment, item);
    const sheetItemSnap = buildSheetItemRow(shipment, item);

    const resp = await postToBridge({
      action: "upload_batch",
      batchFolderName: batchName,
      shipmentFolderId: shipment.driveShipmentFolderId || "",
      shipmentFolderName: shipRootName,
      subFolderName,
      files,
      rootBarcodeFile: buildVehicleMasterBarcodeFile(shipment),
      sheetMeta: buildSheetMeta(shipment),
      sheetItem: sheetItemSnap
    });

    if (resp.shipmentFolderId) {
      shipment.driveShipmentFolderId = resp.shipmentFolderId;
      shipment.driveShipmentFolderUrl = resp.shipmentFolderUrl;
    }
    if (resp.targetFolderUrl) {
      item.driveItemFolderUrl = resp.targetFolderUrl;
    }

    item.driveSyncedSig = snapSig;
    const nowSig = window.StorageDB.computeItemSyncSignature(shipment, item);
    item.driveSynced = (nowSig === snapSig);

    // If user snapped/added more photos (anh_02, anh_03...) while anh_01 was uploading, immediately queue follow-up!
    if (nowSig !== snapSig) {
      queueTaskKey(`${shipment.id}::${item.id}`, shipment.id, item.id);
    }
    return resp;
  }

  async function uploadOverview(shipment) {
    const snapOvSig = window.StorageDB.computeOverviewSyncSignature(shipment);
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
      files,
      rootBarcodeFile: buildVehicleMasterBarcodeFile(shipment),
      sheetMeta: buildSheetMeta(shipment)
    });
    if (resp.shipmentFolderId) {
      shipment.driveShipmentFolderId = resp.shipmentFolderId;
      shipment.driveShipmentFolderUrl = resp.shipmentFolderUrl;
    }
    shipment.overviewDriveSyncedSig = snapOvSig;
    const nowOvSig = window.StorageDB.computeOverviewSyncSignature(shipment);
    shipment.overviewDriveSynced = (nowOvSig === snapOvSig);
    if (nowOvSig !== snapOvSig) {
      queueTaskKey(`${shipment.id}::__OVERVIEW__`, shipment.id, null);
    }
    return resp;
  }

  async function flushShipmentRootManifestToDrive(shipment) {
    if (!shipment || !shipment.driveShipmentFolderId) return;
    shipment.lastDriveSyncAt = Date.now();
    const allItems = shipment.items || [];
    const rootFiles = [
      buildVehicleMasterBarcodeFile(shipment),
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
    const allSheetItems = allItems.map((it) => buildSheetItemRow(shipment, it));
    await postToBridge({
      action: "upload_batch",
      shipmentFolderId: shipment.driveShipmentFolderId,
      subFolderName: "",
      files: rootFiles,
      sheetMeta: buildSheetMeta(shipment),
      sheetAllItems: allSheetItems
    });
    if (window.StorageDB) {
      await window.StorageDB.saveShipment(shipment);
    }
  }

  function enqueueAutoUpload(shipment, targetItemOrNull) {
    if (!isConfigured() || !config.autoUpload) return;
    const key = targetItemOrNull ? `${shipment.id}::${targetItemOrNull.id}` : `${shipment.id}::__OVERVIEW__`;
    queueTaskKey(key, shipment.id, targetItemOrNull ? targetItemOrNull.id : null);
    processQueue();
  }

  async function processQueue() {
    if (isProcessingQueue || !uploadQueue.length) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      emitStatus({ state: "error", text: `Chờ Wi-Fi (${uploadQueue.length})` });
      return;
    }
    isProcessingQueue = true;
    const touchedShipmentIds = new Set();

    while (uploadQueue.length > 0) {
      // Shift BEFORE awaiting network call so any new photos taken during upload enqueue a fresh follow-up task!
      const task = uploadQueue.shift();
      const ship = window.AppCurrentShipmentGetter && window.AppCurrentShipmentGetter(task.shipmentId)
        ? window.AppCurrentShipmentGetter(task.shipmentId)
        : (await window.StorageDB.getShipmentById(task.shipmentId));

      if (!ship) {
        continue;
      }

      const item = task.itemId ? (ship.items || []).find((i) => i.id === task.itemId) : null;
      const pLen = item ? ((item.photos && item.photos.length) || 0) : ((ship.overviewPhotos && ship.overviewPhotos.length) || 0);
      const label = item ? `#${item.folderId} (${pLen} ảnh)` : `0000_TONG_QUAN (${pLen} ảnh)`;

      emitStatus({
        state: "uploading",
        text: `Drive+Sheet (${label})...`,
        remaining: uploadQueue.length
      });

      try {
        if (item) {
          await uploadSingleItem(ship, item);
        } else {
          await uploadOverview(ship);
        }
        touchedShipmentIds.add(ship.id);
        if (window.StorageDB) {
          await window.StorageDB.saveShipment(ship);
        }
        if (typeof itemSyncedCallback === "function") {
          itemSyncedCallback(ship.id, item ? item.id : null);
        }

        // Once all item uploads finish, flush updated du_lieu_kien_hang.json + CSV + HTML + Sheet reconciliation!
        if (uploadQueue.length === 0 && touchedShipmentIds.size > 0) {
          const idsToFlush = Array.from(touchedShipmentIds);
          touchedShipmentIds.clear();
          for (const sid of idsToFlush) {
            const latestShip = (window.AppCurrentShipmentGetter && window.AppCurrentShipmentGetter(sid))
              || (await window.StorageDB.getShipmentById(sid));
            if (latestShip && latestShip.driveShipmentFolderId) {
              emitStatus({ state: "uploading", text: "Cập nhật hồ sơ & Sheet..." });
              await flushShipmentRootManifestToDrive(latestShip);
            }
          }
        }

        emitStatus({
          state: "connected",
          text: uploadQueue.length > 0 ? `Còn ${uploadQueue.length}...` : `Đã lưu ${label} ✓`,
          url: ship.driveShipmentFolderUrl || DEFAULT_FOLDER_URL
        });
      } catch (err) {
        task.retries = (task.retries || 0) + 1;
        if (task.retries < 3) {
          uploadQueue.unshift(task);
        }
        emitStatus({
          state: "error",
          text: `Mạng chậm (${label})`,
          error: err.message
        });
        break;
      }
    }

    isProcessingQueue = false;
  }

  if (typeof window !== "undefined") {
    window.addEventListener("online", () => {
      if (uploadQueue.length > 0) processQueue();
    });
  }

  async function syncFullShipmentToDrive(shipment, onProgress, summaryCsvText = "", forceAll = false) {
    const batchName = window.ReportExporter.getBatchFolderName(shipment);
    const shipRootName = window.ReportExporter.getShipmentRootName(shipment);
    const sheetMeta = buildSheetMeta(shipment);

    const ensured = await postToBridge({
      action: "ensure_shipment",
      batchFolderName: batchName,
      shipmentFolderName: shipRootName,
      summaryCsvText: summaryCsvText || "",
      sheetMeta
    });
    shipment.driveShipmentFolderId = ensured.shipmentFolderId;
    shipment.driveShipmentFolderUrl = ensured.shipmentFolderUrl;

    const allItems = shipment.items || [];
    const itemsToSync = forceAll
      ? allItems
      : allItems.filter((it) => !window.StorageDB.isItemSynced(shipment, it));

    const needOverview = forceAll || !window.StorageDB.isOverviewSynced(shipment);
    const totalSteps = itemsToSync.length + (needOverview ? 1 : 0) + 1;
    let step = 0;

    if (needOverview) {
      step++;
      if (onProgress) onProgress(step, totalSteps, "0000_TONG_QUAN_KIEN");
      const snapOvSig = window.StorageDB.computeOverviewSyncSignature(shipment);
      const ovFiles = buildOverviewFilesPayload(shipment);
      await postToBridge({
        action: "upload_batch",
        shipmentFolderId: ensured.shipmentFolderId,
        subFolderName: "0000_TONG_QUAN_KIEN",
        files: ovFiles.length > 0 ? ovFiles : [{
          name: "README.txt",
          mimeType: "text/plain;charset=utf-8",
          text: "Thư mục lưu ảnh tổng quan xe / kiện hàng.\r\n"
        }]
      });
      shipment.overviewDriveSyncedSig = snapOvSig;
      shipment.overviewDriveSynced = (window.StorageDB.computeOverviewSyncSignature(shipment) === snapOvSig);
    }

    for (let i = 0; i < itemsToSync.length; i++) {
      const item = itemsToSync[i];
      const subName = window.ReportExporter.getItemFolderName(item, shipment.folderNaming);
      step++;
      if (onProgress) onProgress(step, totalSteps, `${subName} (${(item.photos || []).length} ảnh)`);

      const snapSig = window.StorageDB.computeItemSyncSignature(shipment, item);
      const files = await buildItemFilesPayload(shipment, item);
      const itemResp = await postToBridge({
        action: "upload_batch",
        shipmentFolderId: ensured.shipmentFolderId,
        subFolderName: subName,
        files,
        sheetItem: buildSheetItemRow(shipment, item)
      });
      if (itemResp.targetFolderUrl) {
        item.driveItemFolderUrl = itemResp.targetFolderUrl;
      }
      item.driveSyncedSig = snapSig;
      item.driveSynced = (window.StorageDB.computeItemSyncSignature(shipment, item) === snapSig);
    }

    step++;
    if (onProgress) onProgress(step, totalSteps, "Cập nhật Google Sheet & Hồ sơ");
    shipment.lastDriveSyncAt = Date.now();

    const rootFiles = [
      buildVehicleMasterBarcodeFile(shipment),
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

    // Reconcile full item table for this shipment in Google Sheet!
    const allSheetItems = allItems.map((it) => buildSheetItemRow(shipment, it));
    await postToBridge({
      action: "upload_batch",
      shipmentFolderId: ensured.shipmentFolderId,
      subFolderName: "",
      files: rootFiles,
      sheetMeta: buildSheetMeta(shipment),
      sheetAllItems: allSheetItems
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

  async function listRemoteCrates() {
    const resp = await postToBridge({ action: "list_crates" });
    return resp.crates || [];
  }

  async function pullRemoteCrate(jsonFileId) {
    const resp = await postToBridge({ action: "pull_crate", jsonFileId });
    if (!resp.shipmentJson) throw new Error("File dữ liệu kiện hàng rỗng.");
    const ship = JSON.parse(resp.shipmentJson);
    if (!ship || !ship.code) throw new Error("Dữ liệu kiện hàng không hợp lệ.");
    (ship.items || []).forEach((it) => {
      it.driveSyncedSig = window.StorageDB.computeItemSyncSignature(ship, it);
      it.driveSynced = true;
    });
    ship.overviewDriveSyncedSig = window.StorageDB.computeOverviewSyncSignature(ship);
    ship.overviewDriveSynced = true;
    return ship;
  }

  function getBridgeSourceCode(customFolderId, customSheetId) {
    const fid = extractFolderId(customFolderId || config.folderId || DEFAULT_FOLDER_ID);
    const sid = extractSpreadsheetId(customSheetId || config.spreadsheetId || DEFAULT_SPREADSHEET_ID);
    return `const DEFAULT_ROOT_FOLDER_ID = "${fid}";
const DEFAULT_SPREADSHEET_ID = "${sid}";

function doGet(e) {
  return jsonResponse({ ok: true, defaultFolderId: DEFAULT_ROOT_FOLDER_ID, defaultSpreadsheetId: DEFAULT_SPREADSHEET_ID });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(28000);
  try {
    const body = JSON.parse(e.postData.contents);
    const action = body.action || "ping";
    const rootFolder = DriveApp.getFolderById((body.rootFolderId || DEFAULT_ROOT_FOLDER_ID).trim());
    const spreadsheetId = (body.spreadsheetId || DEFAULT_SPREADSHEET_ID).trim();

    if (action === "ping") {
      var sTitle = "", sUrl = "";
      if (spreadsheetId) {
        var ss = SpreadsheetApp.openById(spreadsheetId);
        ensureTabs(ss);
        sTitle = ss.getName();
        sUrl = ss.getUrl();
      }
      return jsonResponse({ ok: true, folderId: rootFolder.getId(), folderName: rootFolder.getName(), folderUrl: rootFolder.getUrl(), spreadsheetId: spreadsheetId, sheetTitle: sTitle, sheetUrl: sUrl });
    }
    if (action === "ensure_shipment") {
      var resChain = resolveChain(rootFolder, body.batchFolderName || "");
      var parentF = resChain.leaf;
      var dateF = resChain.first || rootFolder;
      if (body.summaryCsvText) {
        upsertFile(dateF, "TONG_HOP_CAC_XE_TRONG_NGAY.csv", Utilities.newBlob(String(body.summaryCsvText), "text/csv;charset=utf-8", "TONG_HOP_CAC_XE_TRONG_NGAY.csv"));
      }
      const shipFolder = getOrCreateSubFolder(parentF, sanitizeName(body.shipmentFolderName || "XE-KIEN-01"));
      if (spreadsheetId && body.sheetMeta) syncShipRow(spreadsheetId, body.sheetMeta, shipFolder.getUrl());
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
      if (body.rootBarcodeFile && body.rootBarcodeFile.base64) {
        var rbf = body.rootBarcodeFile;
        var rbName = sanitizeName(rbf.name || "barcode_xe.png");
        upsertFile(shipFolder, rbName, Utilities.newBlob(Utilities.base64Decode(rbf.base64), rbf.mimeType || "image/png", rbName));
      }
      var sUrl2 = shipFolder.getUrl(), tUrl2 = targetFolder.getUrl();
      if (spreadsheetId) {
        if (body.sheetMeta) syncShipRow(spreadsheetId, body.sheetMeta, sUrl2);
        if (body.sheetItem) upsertItemRow(spreadsheetId, body.sheetItem, tUrl2);
        if (body.sheetAllItems && Array.isArray(body.sheetAllItems)) replaceShipItems(spreadsheetId, body.sheetMeta ? body.sheetMeta.id : "", body.sheetAllItems, sUrl2);
      }
      return jsonResponse({ ok: true, shipmentFolderId: shipFolder.getId(), shipmentFolderUrl: sUrl2, targetFolderUrl: tUrl2 });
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

function ensureTabs(ss) {
  var s1 = ss.getSheetByName("CHUYEN_XE_KIEN");
  if (!s1) {
    s1 = ss.insertSheet("CHUYEN_XE_KIEN");
    s1.appendRow(["Mã Định Danh (ID)","Ngày Xuất","Công Trình / Phân Loại","Ghi Chú Chuyến","Chuyến Xe / Biển Số","Mã Kiện","Tổng Danh Mục VT","Đã Chụp Ảnh","Tổng SL Sản Phẩm","Trạng Thái Kiện","Người Phụ Trách","Link Folder Ảnh (Drive)","Mã Vạch Chuyến Xe","Cập Nhật Lúc"]);
    s1.setFrozenRows(1);
  }
  var s2 = ss.getSheetByName("CHI_TIET_VAT_TU");
  if (!s2) {
    s2 = ss.insertSheet("CHI_TIET_VAT_TU");
    s2.appendRow(["Khóa Vật Tư (Key_ID)","Mã Kiện ID","Ngày Xuất","Công Trình / Ghi Chú","Chuyến Xe","Mã Kiện","Folder STT","Mã Vật Tư","Tên Vật Tư","Quy Cách / Serial","SL Yêu Cầu","SL Thực Xuất","ĐVT","Trạng Thái QC","Số Ảnh","Link Folder Ảnh VT (Drive)","Người Chụp & Giờ Timemark / Ghi Chú"]);
    s2.setFrozenRows(1);
  }
  return { s1: s1, s2: s2 };
}
function mkLink(ss, url, lbl) {
  if (!url) return "";
  var loc = String(ss.getSpreadsheetLocale() || "vi_VN").toLowerCase();
  var sep = (loc.indexOf("vi") === 0 || loc.indexOf("de") === 0 || loc.indexOf("fr") === 0) ? ";" : ",";
  return '=HYPERLINK("' + url + '"' + sep + ' "' + String(lbl || "Mở Drive").replace(/"/g, "'") + '")';
}
function syncShipRow(sid, m, dUrl) {
  var ss = SpreadsheetApp.openById(sid), s1 = ensureTabs(ss).s1;
  var nowStr = Utilities.formatDate(new Date(), "Asia/Ho_Chi_Minh", "yyyy-MM-dd HH:mm:ss");
  var row = [m.id, m.date||"", m.groupLabel||"", m.shipmentNote||"", m.vehicle||"", m.code||"", Number(m.itemCount)||0, Number(m.photographedCount)||0, Number(m.totalQty)||0, m.statusText||"Đang đóng gói", m.staff||"", mkLink(ss, dUrl, "📁 Mở Folder & Barcode Xe"), m.vehicleBarcodePayload||"", nowStr];
  var lr = s1.getLastRow();
  if (lr >= 2) {
    var ids = s1.getRange(2, 1, lr - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(m.id)) { s1.getRange(i + 2, 1, 1, row.length).setValues([row]); return; }
    }
  }
  s1.appendRow(row);
}
function fmtItem(ss, it, fUrl) {
  return [it.keyId, it.shipmentId, it.date||"", it.groupLabel||"", it.vehicle||"", it.crateCode||"", "'" + String(it.folderId||"0001"), it.code||"", it.name||"", it.spec||"", Number(it.qty)||0, Number(it.actualQty)||0, it.unit||"cái", it.qcText||"CHỜ KIỂM", Number(it.photoCount)||0, mkLink(ss, fUrl, "🖼️ Xem Ảnh #" + (it.folderId||"0001")), it.auditNote||""];
}
function upsertItemRow(sid, it, fUrl) {
  var ss = SpreadsheetApp.openById(sid), s2 = ensureTabs(ss).s2;
  var row = fmtItem(ss, it, fUrl), lr = s2.getLastRow();
  if (lr >= 2) {
    var ks = s2.getRange(2, 1, lr - 1, 1).getValues();
    for (var i = 0; i < ks.length; i++) {
      if (String(ks[i][0]) === String(it.keyId)) { s2.getRange(i + 2, 1, 1, row.length).setValues([row]); return; }
    }
  }
  s2.appendRow(row);
}
function replaceShipItems(sid, shipId, arr, sUrl) {
  if (!shipId) return;
  var ss = SpreadsheetApp.openById(sid), s2 = ensureTabs(ss).s2, lr = s2.getLastRow();
  var kept = [], linkMap = {};
  if (lr >= 2) {
    var fms = s2.getRange(2, 16, lr - 1, 1).getFormulas();
    var vals = s2.getRange(2, 1, lr - 1, 17).getValues();
    for (var i = 0; i < vals.length; i++) {
      var r = vals[i];
      if (fms[i][0]) r[15] = fms[i][0];
      if (String(r[1]) === String(shipId)) { if (fms[i][0]) linkMap[String(r[0])] = fms[i][0]; }
      else kept.push(r);
    }
  }
  for (var j = 0; j < arr.length; j++) {
    var row = fmtItem(ss, arr[j], sUrl);
    if (linkMap[String(arr[j].keyId)]) row[15] = linkMap[String(arr[j].keyId)];
    kept.push(row);
  }
  if (lr >= 2) s2.getRange(2, 1, lr - 1, 17).clearContent();
  if (kept.length > 0) s2.getRange(2, 1, kept.length, 17).setValues(kept);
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
    DEFAULT_SPREADSHEET_ID,
    DEFAULT_SPREADSHEET_URL,
    DEFAULT_SCRIPT_URL,
    extractFolderId,
    extractSpreadsheetId,
    loadConfig,
    saveConfig,
    getConfig,
    isConfigured,
    consumeJustConnectedViaUrl,
    buildShareableMobileLink,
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
