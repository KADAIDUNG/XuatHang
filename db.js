/**
 * IndexedDB Storage Layer for XuatHangPro (Clean Production Edition)
 */

(function () {
  const DB_NAME = "XuatHangProDB";
  const DB_VERSION = 1;
  const STORE_SHIPMENTS = "shipments";
  const STORE_SETTINGS = "settings";

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_SHIPMENTS)) {
          db.createObjectStore(STORE_SHIPMENTS, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
          db.createObjectStore(STORE_SETTINGS, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function computeItemSyncSignature(shipment, item) {
    if (!item) return "";
    const photos = item.photos || [];
    const pSig = photos.map((p) => `${(p.dataUrl || "").length}:${p.capturedAt || ""}`).join(",");
    const naming = (shipment && shipment.folderNaming) || "id_only";
    return `v2|${naming}|${item.folderId || ""}|${item.code || ""}|${item.name || ""}|${item.spec || ""}|${item.qty ?? ""}|${item.actualQty ?? ""}|${item.unit || ""}|${item.status || ""}|${item.note || ""}|${photos.length}|${pSig}`;
  }

  function isItemSynced(shipment, item) {
    if (!item || item.driveSynced !== true || !item.driveSyncedSig) return false;
    return item.driveSyncedSig === computeItemSyncSignature(shipment, item);
  }

  function computeOverviewSyncSignature(shipment) {
    const photos = (shipment && shipment.overviewPhotos) || [];
    const pSig = photos.map((p) => `${(p.dataUrl || "").length}:${p.capturedAt || ""}`).join(",");
    return `ov2|${photos.length}|${pSig}`;
  }

  function isOverviewSynced(shipment) {
    if (!shipment || shipment.overviewDriveSynced !== true || !shipment.overviewDriveSyncedSig) return false;
    return shipment.overviewDriveSyncedSig === computeOverviewSyncSignature(shipment);
  }

  function extractSummary(s) {
    const items = s.items || [];
    let photographedCount = 0;
    let okCount = 0;
    let issueCount = 0;
    let dirtyCount = 0;
    let totalQty = 0;
    let totalPhotoFiles = (s.overviewPhotos && s.overviewPhotos.length) || 0;
    const itemIndex = [];

    if (totalPhotoFiles > 0 && !isOverviewSynced(s)) {
      dirtyCount++;
    }

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const pCount = (it.photos && it.photos.length) || 0;
      totalPhotoFiles += pCount;
      if (pCount > 0) photographedCount++;
      if (it.status === "ok") okCount++;
      if (it.status === "issue") issueCount++;
      if (!isItemSynced(s, it)) dirtyCount++;
      const q = (it.actualQty !== undefined && it.actualQty !== "") ? Number(it.actualQty) : (Number(it.qty) || 0);
      if (Number.isFinite(q)) totalQty += q;

      const firstPhoto = pCount > 0 ? it.photos[0] : null;
      const rawHay = `${s.date || ""} ${s.code || ""} ${s.project || ""} ${s.shipmentNote || ""} ${s.vehicle || ""} ${it.folderId || ""} ${it.code || ""} ${it.name || ""} ${it.spec || ""} ${it.note || ""} ${firstPhoto && firstPhoto.capturedBy ? firstPhoto.capturedBy : (s.staff || "")}`;
      const asciiHay = rawHay.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");
      itemIndex.push({
        itemId: it.id,
        folderId: it.folderId || "0001",
        code: it.code || "",
        name: it.name || "",
        spec: it.spec || "",
        qty: it.qty ?? 1,
        actualQty: it.actualQty !== undefined && it.actualQty !== "" ? it.actualQty : (it.qty ?? 1),
        unit: it.unit || "cái",
        status: it.status || "pending",
        note: it.note || "",
        photoCount: pCount,
        capturedAt: firstPhoto ? (firstPhoto.capturedAt || "") : "",
        capturedBy: firstPhoto ? (firstPhoto.capturedBy || s.staff || "") : (s.staff || ""),
        _q: `${rawHay} ${asciiHay}`.toLowerCase()
      });
    }

    const cleanProj = String(s.project !== undefined ? s.project : (s.customer || "")).trim();
    const cleanNote = String(s.shipmentNote || "").trim();

    return {
      id: s.id,
      code: s.code || "Kien-01",
      vehicle: s.vehicle || "",
      project: cleanProj,
      shipmentNote: cleanNote,
      batchGroup: cleanProj || cleanNote || s.batchGroup || "",
      customer: cleanProj || cleanNote || "",
      date: s.date || "",
      staff: s.staff || "",
      prefix: s.prefix || "VT",
      folderNaming: s.folderNaming || "id_only",
      isLocked: Boolean(s.isLocked),
      lockedBy: s.lockedBy || "",
      lockedAt: s.lockedAt || "",
      isDemoSeed: Boolean(s.isDemoSeed),
      driveShipmentFolderId: s.driveShipmentFolderId || "",
      driveShipmentFolderUrl: s.driveShipmentFolderUrl || "",
      lastDriveSyncAt: s.lastDriveSyncAt || 0,
      updatedAt: s.updatedAt || 0,
      overviewPhotoCount: (s.overviewPhotos && s.overviewPhotos.length) || 0,
      totalPhotoFiles,
      itemCount: items.length,
      photographedCount,
      okCount,
      issueCount,
      dirtyCount,
      totalQty,
      itemIndex
    };
  }

  async function getAllShipmentSummaries() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const summaries = [];
      const tx = db.transaction(STORE_SHIPMENTS, "readonly");
      const req = tx.objectStore(STORE_SHIPMENTS).openCursor();
      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) {
          summaries.push(extractSummary(cursor.value));
          cursor.continue();
        } else {
          summaries.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
          resolve(summaries);
        }
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function getShipmentById(id) {
    if (!id) return null;
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SHIPMENTS, "readonly");
      const req = tx.objectStore(STORE_SHIPMENTS).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveShipment(shipment) {
    const db = await openDB();
    shipment.updatedAt = Date.now();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SHIPMENTS, "readwrite");
      tx.objectStore(STORE_SHIPMENTS).put(shipment);
      tx.oncomplete = () => resolve(extractSummary(shipment));
      tx.onerror = () => reject(tx.error);
    });
  }

  async function deleteShipment(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SHIPMENTS, "readwrite");
      tx.objectStore(STORE_SHIPMENTS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function clearAllShipments() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SHIPMENTS, "readwrite");
      tx.objectStore(STORE_SHIPMENTS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getSetting(key, defaultValue = null) {
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_SETTINGS, "readonly");
      const req = tx.objectStore(STORE_SETTINGS).get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : defaultValue);
      req.onerror = () => resolve(defaultValue);
    });
  }

  async function setSetting(key, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SETTINGS, "readwrite");
      tx.objectStore(STORE_SETTINGS).put({ key, value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  window.StorageDB = {
    computeItemSyncSignature,
    isItemSynced,
    computeOverviewSyncSignature,
    isOverviewSynced,
    extractSummary,
    getAllShipmentSummaries,
    getShipmentById,
    saveShipment,
    deleteShipment,
    clearAllShipments,
    getSetting,
    setSetting
  };
})();
