/**
 * XUẤT HÀNG PRO (v4 - Real Warehouse Packer Edition)
 * Built & Refined through QA + End-User Warehouse Packing Simulation:
 * - Compact 1-Row Header + Zero-Scroll Camera & Quantity Inspection Layout
 * - Split Overflow Items to New Crate (when box is full), Move Item Across Crates, Clone Crate Template
 * - Excel-like Quick Grid Editor (Tab/Enter navigation across 50+ items)
 * - 90-Degree Photo Rotation, 1-Tap Note Chips, Vietnamese Voice Readout (Web Speech API)
 * - Duplicate Folder ID Guard, Crate Seal/Lock, Lazy-Load RAM, Smart Delta & Team Drive Sync
 */

(function () {
  const OVERVIEW_ID = "__OVERVIEW__";

  const state = {
    summaries: [],
    currentShipment: null,
    selectedId: null,
    explicitOverviewClick: false,
    expandedIds: new Set(),
    filterMode: "all",
    searchQuery: "",
    dirHandle: null,
    mediaStream: null,
    facingMode: "environment",
    selectedDeviceId: "",
    torchOn: false,
    scanningBarcode: false,
    operatorName: "",
    timemarkLoc: "Kho Xuất Hàng",
    mobileTab: "center",
    editingShipmentMode: "new",
    lbPhotos: [],
    lbIndex: 0,
    gsCurrentResults: [],
    gsPreviewTarget: null,
    selectedPhotoIndices: new Set(),
    lastClickedPhotoIdx: -1,
    _lastGalleryFolderKey: "",
    batchUploadEntries: [],
    pendingUploadFiles: null,
    lastScannedShipment: null,
    lastScannedRawText: "",
    camFullscreen: false,
    _pushedFsHistory: false,
    _pendingNewItemForCam: false
  };

  const $ = (id) => document.getElementById(id);

  window.AppCurrentShipmentGetter = function (id) {
    if (state.currentShipment && state.currentShipment.id === id) {
      return state.currentShipment;
    }
    return null;
  };

  function playBeep(freq = 880, durationMs = 95) {
    if (!$("chkBeep") || !$("chkBeep").checked) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.16, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationMs / 1000);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + durationMs / 1000);
      setTimeout(() => ctx.close(), durationMs + 60);
    } catch (_) {}
  }

  // Vietnamese Voice Assistant for hands-free pallet picking!
  function speakItemAloud(item, force = false) {
    if (!item) return;
    if (!force && (!$("chkVoiceRead") || !$("chkVoiceRead").checked)) return;
    if (typeof window.speechSynthesis === "undefined") {
      if (force) showToast("Trình duyệt này không hỗ trợ đọc giọng nói.", "error");
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const qty = item.actualQty !== undefined && item.actualQty !== "" ? item.actualQty : item.qty;
      const numVal = parseInt(item.folderId, 10) || item.folderId;
      const text = `Mục ${numVal}: ${item.name}, số lượng ${qty} ${item.unit || "cái"}`;
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "vi-VN";
      utter.rate = 1.08;
      window.speechSynthesis.speak(utter);
    } catch (_) {}
  }

  function showToast(msg, type = "info") {
    const wrap = $("toastContainer");
    if (!wrap) return;

    // Deduplicate identical active toast messages so repeated taps never flood the screen!
    const existing = Array.from(wrap.children).find((node) => node.dataset && node.dataset.rawMsg === msg);
    if (existing) {
      existing.className = `toast ${type}`;
      existing.style.opacity = "1";
      if (existing._hideTimer) clearTimeout(existing._hideTimer);
      existing._hideTimer = setTimeout(() => {
        existing.style.opacity = "0";
        existing.style.transition = "opacity 0.25s";
        setTimeout(() => existing.remove(), 260);
      }, 3100);
      return;
    }

    // Cap visible toasts at 2 maximum
    while (wrap.children.length >= 2) {
      wrap.firstElementChild.remove();
    }

    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.dataset.rawMsg = msg;
    el.textContent = msg;
    wrap.appendChild(el);
    el._hideTimer = setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s";
      setTimeout(() => el.remove(), 260);
    }, 3100);
  }

  const VIETNAMESE_WEEKDAYS = [
    "Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"
  ];

  function getTimemarkClockParts(d = new Date()) {
    const pad = (n) => String(n).padStart(2, "0");
    return {
      timeStr: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
      dateViStr: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`,
      weekdayStr: VIETNAMESE_WEEKDAYS[d.getDay()],
      isoTs: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    };
  }

  function updateLiveTimemarkClock() {
    const parts = getTimemarkClockParts(new Date());
    if ($("tmLiveTime")) $("tmLiveTime").textContent = parts.timeStr;
    if ($("tmLiveDate")) $("tmLiveDate").textContent = parts.dateViStr;
    if ($("tmLiveWeekday")) $("tmLiveWeekday").textContent = parts.weekdayStr;
  }

  function updateLiveTimemarkDetails() {
    const hud = $("liveTimemarkHud");
    const miniTag = $("cameraOverlayTag");
    if (!hud) return;

    const showTm = !$("chkWatermark") || $("chkWatermark").checked;
    hud.style.display = showTm ? "block" : "none";
    if (miniTag) miniTag.style.display = showTm ? "none" : "block";

    const ship = state.currentShipment;
    if (!ship) {
      $("tmLineProject").textContent = "🚚 Chưa chọn Chuyến xe / Công trình";
      $("tmLineItem").textContent = "📦 Nhấn nút [+ Xe] để tạo chuyến xuất thực tế";
      const op0 = state.operatorName || "";
      const loc0 = state.timemarkLoc || "Kho Xuất Hàng";
      $("tmLineMeta").textContent = `${op0 ? "👷 NV: " + op0 + "  •  " : ""}📍 ${loc0}`;
      return;
    }

    const groupInfo = window.ReportExporter.getProjectOrNoteDisplay(ship);
    const veh = ship.vehicle ? `${ship.vehicle} (${ship.code})` : ship.code;
    $("tmLineProject").textContent = `${groupInfo.prefixIcon} ${groupInfo.label}  •  🚚 ${veh}`;

    const item = getActiveItem();
    let relPath = "";
    if (!item) {
      const ovCnt = (ship.overviewPhotos || []).length;
      const isAutoCreateFirst = (!ship.items || ship.items.length === 0) && !state.explicitOverviewClick;
      relPath = isAutoCreateFirst
        ? "0001/anh_01.jpg"
        : `0000_TONG_QUAN_KIEN/kien_${String(ovCnt + 1).padStart(2, "0")}.jpg`;
      $("tmLineItem").textContent = isAutoCreateFirst
        ? "📦 Bấm chụp để tạo tự động Vật tư #0001"
        : "📦 Ảnh tổng quan xe / kiện hàng";
    } else {
      const folderName = window.ReportExporter.getItemFolderName(item, ship.folderNaming);
      const nextIdx = String((item.photos || []).length + 1).padStart(2, "0");
      relPath = `${folderName}/anh_${nextIdx}.jpg`;
      const actual = item.actualQty !== undefined && item.actualQty !== "" ? item.actualQty : item.qty;
      $("tmLineItem").textContent = `📦 #${item.folderId} [${item.code}] ${item.name}  •  SL: ${actual} ${item.unit || "cái"}`;
    }

    const op = state.operatorName || ship.staff || "";
    const loc = state.timemarkLoc || "Kho Xuất Hàng";
    $("tmLineMeta").textContent = `${op ? "👷 NV: " + op + "  •  " : ""}📍 ${loc}  •  📁 ${relPath}`;
  }

  function formatTimestamp(d = new Date()) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function escapeHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getNextAvailableFolderId(items) {
    const existingSet = new Set((items || []).map((i) => String(i.folderId || "").trim()));
    let maxNum = 0;
    (items || []).forEach((it) => {
      const n = parseInt(String(it.folderId || "").replace(/\D/g, ""), 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    });
    let candidateNum = maxNum + 1;
    let candidate = String(candidateNum).padStart(4, "0");
    while (existingSet.has(candidate)) {
      candidateNum++;
      candidate = String(candidateNum).padStart(4, "0");
    }
    return candidate;
  }

  function getNextAvailableCrateCode(basePrefix = "KIEN-") {
    const existingCodes = new Set(state.summaries.map((s) => (s.code || "").toUpperCase()));
    let num = state.summaries.length + 1;
    let candidate = `${basePrefix}${String(num).padStart(3, "0")}`;
    while (existingCodes.has(candidate.toUpperCase())) {
      num++;
      candidate = `${basePrefix}${String(num).padStart(3, "0")}`;
    }
    return candidate;
  }

  function createDefaultShipment(code = "Kien-01", count = 0, prefix = "VT", extra = {}) {
    const items = [];
    for (let i = 1; i <= count; i++) {
      const folderId = String(i).padStart(4, "0");
      items.push({
        id: `item_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
        folderId,
        code: `${prefix}-${folderId}`,
        name: `Vật tư ${folderId}`,
        spec: "",
        qty: 1,
        actualQty: 1,
        unit: "cái",
        status: "pending",
        note: "",
        driveSynced: false,
        photos: []
      });
    }

    const cleanProj = extra.project !== undefined ? String(extra.project).trim() : String(extra.customer || "").trim();
    const cleanShipNote = String(extra.shipmentNote || "").trim();

    return {
      id: `ship_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      code,
      vehicle: extra.vehicle || "",
      project: cleanProj,
      shipmentNote: cleanShipNote,
      batchGroup: cleanProj || cleanShipNote || extra.batchGroup || "",
      customer: cleanProj || cleanShipNote || "",
      date: extra.date || new Date().toISOString().slice(0, 10),
      staff: extra.staff || state.operatorName || "",
      prefix: prefix || "VT",
      folderNaming: extra.folderNaming || "id_only",
      isDemoSeed: Boolean(extra.isDemoSeed),
      isLocked: false,
      overviewPhotos: [],
      overviewDriveSynced: false,
      labelDesign: {
        barcodeType: "hybrid",
        payloadFormat: "vehicle_summary",
        qrDataStyle: "lines",
        showInfoText: true
      },
      items,
      updatedAt: Date.now()
    };
  }

  function upsertSummaryInList(summary) {
    const idx = state.summaries.findIndex((s) => s.id === summary.id);
    if (idx >= 0) state.summaries[idx] = summary;
    else state.summaries.unshift(summary);
  }

  let saveTimer = null;
  async function persistCurrentShipment(immediate = false) {
    if (!state.currentShipment) return;
    if (state.operatorName && !state.currentShipment.staff) {
      state.currentShipment.staff = state.operatorName;
    }
    const summary = window.StorageDB.extractSummary(state.currentShipment);
    upsertSummaryInList(summary);

    if (saveTimer) clearTimeout(saveTimer);
    if (immediate) {
      await window.StorageDB.saveShipment(state.currentShipment);
      await window.StorageDB.setSetting("lastShipmentId", state.currentShipment.id);
    } else {
      const snap = state.currentShipment;
      saveTimer = setTimeout(() => {
        window.StorageDB.saveShipment(snap);
      }, 320);
    }
  }

  async function loadAndSwitchShipment(id) {
    if (saveTimer && state.currentShipment) {
      clearTimeout(saveTimer);
      await window.StorageDB.saveShipment(state.currentShipment);
    }
    const full = await window.StorageDB.getShipmentById(id);
    if (!full) return false;
    state.currentShipment = full;
    upsertSummaryInList(window.StorageDB.extractSummary(full));
    state.explicitOverviewClick = false;
    state.selectedId = (full.items && full.items[0]) ? full.items[0].id : OVERVIEW_ID;
    state.expandedIds.clear();
    if (state.selectedId) state.expandedIds.add(state.selectedId);
    await window.StorageDB.setSetting("lastShipmentId", full.id);
    renderAll();
    return true;
  }

  function getActiveItem() {
    if (!state.currentShipment || state.selectedId === OVERVIEW_ID) return null;
    return (state.currentShipment.items || []).find((it) => it.id === state.selectedId) || null;
  }

  function checkNotLocked() {
    if (state.currentShipment && state.currentShipment.isLocked) {
      playBeep(320, 140);
      showToast("🔒 Kiện hàng này đã CHỐT & NIÊM PHONG! Nhấn 'Mở khóa' nếu cần sửa.", "error");
      return false;
    }
    return true;
  }

  // ======================= UI RENDERERS =======================

  function switchMobileTab(tabName) {
    state.mobileTab = tabName;
    document.querySelectorAll(".mob-tab").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-mob-tab") === tabName);
    });
    const leftP = document.querySelector(".panel-left");
    const centerP = document.querySelector(".panel-center");
    const rightP = document.querySelector(".panel-right");
    if (leftP) leftP.classList.toggle("mobile-active", tabName === "left");
    if (centerP) centerP.classList.toggle("mobile-active", tabName === "center");
    if (rightP) rightP.classList.toggle("mobile-active", tabName === "right");
  }

  function updateOpenDriveLink() {
    if (!window.GDriveSync) return;
    const cfg = window.GDriveSync.getConfig();
    const lnk = $("btnOpenDriveFolder");
    if (lnk) {
      const shipUrl = state.currentShipment && state.currentShipment.driveShipmentFolderUrl;
      lnk.href = shipUrl || `https://drive.google.com/drive/folders/${cfg.folderId || window.GDriveSync.DEFAULT_FOLDER_ID}`;
    }
    const sheetLnk = $("btnOpenGoogleSheet");
    if (sheetLnk) {
      sheetLnk.href = `https://docs.google.com/spreadsheets/d/${cfg.spreadsheetId || window.GDriveSync.DEFAULT_SPREADSHEET_ID}/edit`;
    }
  }

  function refreshDrivePillUI(customStatus) {
    const pill = $("btnDriveSettings");
    const txt = $("driveStatusText");
    const unconfBanner = $("unconfiguredDriveBanner");
    const mobBtn = $("btnMobQuickSync");
    const mobIco = $("mobQuickSyncIcon");
    if (!pill || !txt || !window.GDriveSync) return;

    const configured = window.GDriveSync.isConfigured();
    if (unconfBanner) {
      unconfBanner.style.display = configured ? "none" : "flex";
    }

    pill.classList.remove("connected", "uploading", "error");
    if (mobBtn) mobBtn.classList.remove("uploading", "error");

    if (customStatus) {
      if (customStatus.state) pill.classList.add(customStatus.state);
      txt.textContent = `☁️ ${customStatus.text}`;
      if (mobBtn && mobIco) {
        if (customStatus.state === "uploading") {
          mobBtn.classList.add("uploading");
          mobIco.textContent = "☁️⏳";
        } else if (customStatus.state === "error") {
          mobBtn.classList.add("error");
          mobIco.textContent = "☁️!";
        } else {
          mobIco.textContent = "☁️✓";
        }
      }
      updateOpenDriveLink();
      return;
    }

    const cfg = window.GDriveSync.getConfig();
    if (configured) {
      pill.classList.add("connected");
      txt.textContent = `☁️ Drive+Sheet${cfg.autoUpload ? " (Auto)" : ""}`;
      if (mobIco) mobIco.textContent = "☁️✓";
    } else {
      txt.textContent = "☁️ Drive+Sheet";
      if (mobBtn) mobBtn.classList.add("error");
      if (mobIco) mobIco.textContent = "☁️!";
    }
    updateOpenDriveLink();
  }

  function renderShipmentSelector() {
    const sel = $("shipmentSelect");
    sel.innerHTML = "";
    $("totalCratesBadge").textContent = state.summaries.length;

    if (state.summaries.length === 0) {
      const emptyOpt = document.createElement("option");
      emptyOpt.value = "";
      emptyOpt.textContent = "— Chưa có chuyến xe / kiện nào (Nhấn + Xe) —";
      sel.appendChild(emptyOpt);
      $("lockedCrateBanner").style.display = "none";
      updateOpenDriveLink();
      return;
    }

    // Group dropdown cleanly by Construction Project (or Note if no project!)
    const grouped = {};
    state.summaries.forEach((s) => {
      const info = window.ReportExporter.getProjectOrNoteDisplay(s);
      const groupTitle = info.hasProject
        ? `🏗️ Công trình: ${info.label}`
        : `📝 Ghi chú: ${info.label}`;
      if (!grouped[groupTitle]) grouped[groupTitle] = [];
      grouped[groupTitle].push({ s, info });
    });

    Object.keys(grouped).forEach((gLabel) => {
      const optGroup = document.createElement("optgroup");
      optGroup.label = gLabel;
      grouped[gLabel].forEach(({ s, info }) => {
        const opt = document.createElement("option");
        opt.value = s.id;
        const lockIcon = s.isLocked ? "🔒 " : "";
        const vehText = s.vehicle ? `${s.vehicle} (${s.code})` : s.code;
        // Clear & unmistakable even when dropdown is closed:
        opt.textContent = `${lockIcon}${info.prefixIcon} ${info.label} ▸ 🚚 ${vehText} [${s.itemCount} VT]`;
        if (state.currentShipment && s.id === state.currentShipment.id) opt.selected = true;
        optGroup.appendChild(opt);
      });
      sel.appendChild(optGroup);
    });

    if (state.currentShipment) {
      $("folderNamingSelect").value = state.currentShipment.folderNaming || "id_only";
      syncDesignerControlsFromShipment();
      updateOpenDriveLink();

      const locked = Boolean(state.currentShipment.isLocked);
      $("lockedCrateBanner").style.display = locked ? "flex" : "none";
      const lockBtn = $("btnToggleLockCrate");
      lockBtn.textContent = locked ? "🔓 Đã Khóa" : "🔒 Chốt Kiện";
      lockBtn.className = locked ? "btn btn-warning btn-sm" : "btn btn-dark btn-sm";
    }
  }

  function renderStats() {
    const ship = state.currentShipment;
    if (!ship) {
      $("statTotal").textContent = "0";
      $("statPhotographed").textContent = "0";
      $("statOk").textContent = "0";
      $("statIssue").textContent = "0";
      $("progressPercentText").textContent = "0% (0/0)";
      $("progressBarFill").style.width = "0%";
      $("mobTabStat").textContent = "0/0";
      return;
    }
    const items = ship.items || [];
    const total = items.length;
    const photographed = items.filter((i) => i.photos && i.photos.length > 0).length;
    const okCount = items.filter((i) => i.status === "ok").length;
    const issueCount = items.filter((i) => i.status === "issue").length;
    const pct = total > 0 ? Math.round((photographed / total) * 100) : 0;

    $("statTotal").textContent = total;
    $("statPhotographed").textContent = photographed;
    $("statOk").textContent = okCount;
    $("statIssue").textContent = issueCount;
    $("progressPercentText").textContent = `${pct}% (${photographed}/${total})`;
    $("progressBarFill").style.width = `${pct}%`;
    $("mobTabStat").textContent = `${photographed}/${total}`;
  }

  function getFilteredItems() {
    if (!state.currentShipment) return [];
    const q = state.searchQuery.trim().toLowerCase();
    return (state.currentShipment.items || []).filter((item) => {
      const hasPhoto = item.photos && item.photos.length > 0;
      if (state.filterMode === "unphotographed" && hasPhoto) return false;
      if (state.filterMode === "photographed" && !hasPhoto) return false;
      if (state.filterMode === "issue" && item.status !== "issue") return false;

      if (q) {
        const hay = `${item.folderId} ${item.code} ${item.name} ${item.spec || ""} ${item.note || ""}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }

  function renderFolderTree() {
    const container = $("folderTreeContainer");
    const ship = state.currentShipment;
    if (!ship || state.summaries.length === 0) {
      container.innerHTML = `
        <div style="padding:26px 14px;text-align:center;background:#f8fafc;border:1.5px dashed #cbd5e1;border-radius:10px;margin-top:6px">
          <div style="font-size:32px;margin-bottom:8px">🚚</div>
          <div style="font-weight:800;font-size:13.5px;color:#0f172a;margin-bottom:6px">Chưa có chuyến xe nào trên thiết bị này</div>
          <div style="font-size:12px;color:#64748b;margin-bottom:14px;line-height:1.5">
            Tạo chuyến xe mới để bắt đầu chụp, hoặc kéo các chuyến xe đã chụp từ điện thoại / Google Drive về máy này:
          </div>
          <div style="display:flex;flex-direction:column;gap:8px;align-items:center">
            <button type="button" class="btn btn-primary" data-empty-create="1">➕ Tạo Chuyến Xe / Công Trình</button>
            <button type="button" class="btn btn-outline btn-sm" data-empty-pull-drive="1">☁️🔄 Kéo Xe &amp; Ảnh Từ Google Drive Về Máy</button>
          </div>
        </div>
      `;
      return;
    }

    const driveConfigured = window.GDriveSync && window.GDriveSync.isConfigured();
    const todayStr = new Date().toISOString().slice(0, 10);

    // Group all crates by Date (Level 1) -> Project or Note (Level 2) -> Vehicle/Crate (Level 3)
    const dateGroups = {};
    state.summaries.forEach((s) => {
      const dKey = s.date || todayStr;
      if (!dateGroups[dKey]) dateGroups[dKey] = {};
      const info = window.ReportExporter.getProjectOrNoteDisplay(s);
      const pKey = `${info.prefixIcon} ${info.hasProject ? info.label : "Ghi chú: " + info.label}`;
      if (!dateGroups[dKey][pKey]) dateGroups[dKey][pKey] = { slug: info.folderSlug, list: [] };
      dateGroups[dKey][pKey].list.push(s);
    });

    const sortedDates = Object.keys(dateGroups).sort((a, b) => b.localeCompare(a));

    let html = `
      <div class="tree-root-label">
        <span>📂 Xuất Hàng/</span>
        <span style="font-size:10.5px;color:#0369a1">${state.summaries.length} xe/kiện</span>
      </div>
    `;

    sortedDates.forEach((dateKey) => {
      const projectsObj = dateGroups[dateKey];
      const projectNames = Object.keys(projectsObj);
      let dateCrateCount = 0;
      let dateItemCount = 0;
      projectNames.forEach((pn) => {
        dateCrateCount += projectsObj[pn].list.length;
        projectsObj[pn].list.forEach((c) => { dateItemCount += (c.itemCount || 0); });
      });

      const isToday = dateKey === todayStr;
      html += `
        <div class="tree-date-group">
          <div class="tree-date-header">
            <span>📅 ${escapeHtml(dateKey)}${isToday ? " (Hôm nay)" : ""}</span>
            <span style="font-size:11px;color:#38bdf8;font-weight:700">${dateCrateCount} xe • ${dateItemCount} VT</span>
          </div>
      `;

      projectNames.forEach((projDisplayKey) => {
        const groupData = projectsObj[projDisplayKey];
        const cratesInProj = groupData.list;

        html += `
          <div class="tree-project-group">
            <div class="tree-project-title">
              <span title="Thư mục: ${escapeHtml(groupData.slug)}/">${escapeHtml(projDisplayKey)}</span>
              <span style="font-size:10.5px;color:#64748b;font-weight:600">${cratesInProj.length} xe/kiện</span>
            </div>
        `;

        cratesInProj.forEach((cSum) => {
          const isCurrentCrate = ship.id === cSum.id;
          const vehLabel = cSum.vehicle ? `${cSum.vehicle} • ${cSum.code}` : cSum.code;
          const pCnt = isCurrentCrate
            ? (ship.items || []).filter((i) => i.photos && i.photos.length > 0).length
            : (cSum.photographedCount || 0);
          const totCnt = isCurrentCrate ? (ship.items || []).length : (cSum.itemCount || 0);

          html += `
            <div class="tree-crate-card ${isCurrentCrate ? "active-crate" : ""}">
              <div class="tree-crate-header" data-switch-crate="${cSum.id}" title="Click để mở danh sách ${totCnt} vật tư của ${escapeHtml(vehLabel)}">
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                  ${isCurrentCrate ? "▼" : "▶"} 🚚 ${cSum.isLocked ? "🔒 " : ""}${escapeHtml(vehLabel)}
                </span>
                <span class="pill-count ${pCnt > 0 && pCnt === totCnt ? "has-photo" : ""}" style="flex-shrink:0">
                  📷 ${pCnt}/${totCnt} VT
                </span>
              </div>
          `;

          // Render Level-4 item folders (1 Vehicle Barcode + 0000_TONG_QUAN + 0001..NNNN) inside the currently active Vehicle/Crate!
          if (isCurrentCrate) {
            const vehBcName = window.BarcodeEngine.getVehicleBarcodeFilename(ship);
            html += `<div class="tree-crate-items">`;
            html += `<div class="tree-file" style="margin:2px 0 6px 4px;padding:4px 8px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:6px;color:#166534;font-weight:700">🏷️ ${escapeHtml(vehBcName)} <span style="font-weight:600;color:#15803d;font-size:10.5px">(1 mã tổng cả xe)</span></div>`;

            const ovCount = (ship.overviewPhotos || []).length;
            const ovActive = state.selectedId === OVERVIEW_ID;
            const ovExpanded = state.expandedIds.has(OVERVIEW_ID);
            const ovFilesHtml = ovCount === 0
              ? `<div class="tree-file"><span>(Chưa có ảnh tổng quan xe/kiện)</span></div>`
              : ship.overviewPhotos.map((_, i) => `<div class="tree-file">🖼️ kien_${String(i + 1).padStart(2, "0")}.jpg</div>`).join("");

            html += `
              <div class="tree-node ${ovActive ? "active" : ""} ${ovExpanded ? "expanded" : ""}" data-node-id="${OVERVIEW_ID}">
                <div class="tree-node-row" data-select-id="${OVERVIEW_ID}">
                  <span class="tree-expander" data-toggle-id="${OVERVIEW_ID}">${ovExpanded ? "▼" : "▶"}</span>
                  <span class="tree-folder-icon">📦</span>
                  <div class="tree-info">
                    <div class="tree-folder-name">0000_TONG_QUAN_KIEN</div>
                    <div class="tree-item-sub">Ảnh xe tải / thùng kiện</div>
                  </div>
                  <div class="tree-badges">
                    <span class="pill-count ${ovCount > 0 ? "has-photo" : ""}">📷 ${ovCount}</span>
                  </div>
                </div>
                <div class="tree-children">${ovFilesHtml}</div>
              </div>
            `;

            const filtered = getFilteredItems();
            filtered.forEach((item) => {
              const folderName = window.ReportExporter.getItemFolderName(item, ship.folderNaming);
              const isActive = state.selectedId === item.id;
              const isExpanded = state.expandedIds.has(item.id);
              const itemPhotoCnt = (item.photos || []).length;
              const actual = (item.actualQty !== undefined && item.actualQty !== "") ? item.actualQty : item.qty;

              let childrenHtml = "";
              for (let p = 0; p < itemPhotoCnt; p++) {
                childrenHtml += `<div class="tree-file">🖼️ anh_${String(p + 1).padStart(2, "0")}.jpg</div>`;
              }
              if (itemPhotoCnt === 0) {
                childrenHtml += `<div class="tree-file" style="color:#94a3b8">📷 (Chờ chụp ảnh vật tư)</div>`;
              }
              childrenHtml += `<div class="tree-file">📄 thong_tin_${escapeHtml(item.folderId)}.txt</div>`;

              const isTrulySynced = window.StorageDB.isItemSynced(ship, item);
              const syncIcon = driveConfigured
                ? (isTrulySynced
                    ? `<span title="Đã đồng bộ đủ ${itemPhotoCnt} ảnh lên Google Drive" style="color:#16a34a;font-size:11px;font-weight:800">☁️✓</span>`
                    : `<span title="Còn ảnh mới chưa đồng bộ lên Google Drive" style="color:#d97706;font-size:11px;font-weight:800">☁️•</span>`)
                : "";

              html += `
                <div class="tree-node ${isActive ? "active" : ""} ${isExpanded ? "expanded" : ""}" data-node-id="${item.id}">
                  <div class="tree-node-row" data-select-id="${item.id}">
                    <span class="tree-expander" data-toggle-id="${item.id}">${isExpanded ? "▼" : "▶"}</span>
                    <span class="tree-folder-icon">${itemPhotoCnt > 0 ? "📂" : "📁"}</span>
                    <div class="tree-info">
                      <div class="tree-folder-name">${escapeHtml(folderName)}/</div>
                      <div class="tree-item-sub">${escapeHtml(item.name)} • SL: ${escapeHtml(actual)} ${escapeHtml(item.unit || "cái")}</div>
                    </div>
                    <div class="tree-badges">
                      ${syncIcon}
                      <span class="pill-count ${itemPhotoCnt > 0 ? "has-photo" : ""}">📷 ${itemPhotoCnt}</span>
                      <span class="status-dot ${item.status === "ok" ? "ok" : (item.status === "issue" ? "issue" : "")}"></span>
                    </div>
                  </div>
                  <div class="tree-children">${childrenHtml}</div>
                </div>
              `;
            });

            if (filtered.length === 0) {
              if ((ship.items || []).length === 0) {
                html += `<div style="padding:12px 8px;text-align:center;color:var(--text-muted);background:#f8fafc;border:1.5px dashed #cbd5e1;border-radius:6px;margin-top:4px">
                  <div style="font-weight:700;margin-bottom:3px">Xe/Kiện này đang để số lượng mở (0 VT)</div>
                  <div style="font-size:11px">Bấm <strong>"➕ Món Mới & Chụp"</strong> (hoặc phím <strong>Space</strong>) để tự sinh 0001, 0002...</div>
                </div>`;
              } else {
                html += `<div style="padding:14px;text-align:center;color:var(--text-light)">Không có vật tư khớp bộ lọc</div>`;
              }
            }

            html += `</div>`;
          }

          html += `</div>`;
        });

        html += `</div>`;
      });

      html += `</div>`;
    });

    container.innerHTML = html;
  }

  function renderActiveWorkspace() {
    const ship = state.currentShipment;
    if (!ship) {
      $("activeFolderBadge").textContent = "#----";
      $("activeItemTitle").textContent = "Chưa có chuyến xe / kiện hàng";
      $("qcButtonsWrap").style.display = "none";
      $("itemFormCard").style.display = "none";
      $("overviewInfoCard").style.display = "none";
      $("galleryTitleText").textContent = "🖼️ Ảnh đã lưu (0 ảnh)";
      if ($("btnSelectAllPhotos")) $("btnSelectAllPhotos").style.display = "none";
      if ($("galleryBatchBar")) $("galleryBatchBar").style.display = "none";
      $("photoGalleryGrid").innerHTML = `
        <div class="empty-photos" style="padding:28px 16px">
          <div style="font-weight:800;color:#0f172a;margin-bottom:6px">Chưa có chuyến xe / kiện hàng nào</div>
          <div style="margin-bottom:12px">Nhấn nút <strong>"+ Xe"</strong> ở thanh trên cùng (hoặc chọn nhiều ảnh ngay bên dưới để hệ thống tự nhắc tạo xe).</div>
          <button type="button" class="btn btn-primary btn-sm" data-pick-multi="1">🖼️ Chọn nhiều ảnh từ máy</button>
        </div>
      `;
      const canvas = $("barcodePreviewCanvas");
      if (canvas) {
        canvas.width = 480;
        canvas.height = 180;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#f8fafc";
        ctx.fillRect(0, 0, 480, 180);
        ctx.strokeStyle = "#cbd5e1";
        ctx.strokeRect(4, 4, 472, 172);
        ctx.fillStyle = "#64748b";
        ctx.font = '700 14px "Segoe UI", Arial, sans-serif';
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("Mã vạch xe sẽ tự sinh khi tạo chuyến xe", 240, 90);
      }
      $("barcodeFilenameHint").textContent = "📁 Chưa chọn chuyến xe";
      $("encodedPayloadPreview").textContent = "(Chưa có dữ liệu chuyến xe)";
      $("txtFilePreview").textContent = "(Chưa có dữ liệu vật tư)";
      return;
    }
    const fullRelRoot = window.ReportExporter.getShipmentFullRelativePath(ship);
    const locked = Boolean(ship.isLocked);

    if (state.selectedId === OVERVIEW_ID) {
      $("activeFolderBadge").textContent = "#0000";
      const emptyHint = (!ship.items || ship.items.length === 0) && !state.explicitOverviewClick
        ? " (Kiện trống — Bấm Chụp sẽ tự tạo Vật tư #0001)"
        : "";
      $("activeItemTitle").textContent = "0000_TONG_QUAN_KIEN" + emptyHint;
      $("qcButtonsWrap").style.display = "none";
      $("itemFormCard").style.display = "none";
      $("overviewInfoCard").style.display = "block";

      const photos = ship.overviewPhotos || [];
      const nextIdx = String(photos.length + 1).padStart(2, "0");
      const relPath = (!ship.items || ship.items.length === 0) && !state.explicitOverviewClick
        ? `0001/anh_01.jpg (Tự tạo #0001)`
        : `0000_TONG_QUAN_KIEN/kien_${nextIdx}.jpg`;
      $("cameraOverlayTag").textContent = `📁 ${relPath}`;
      $("targetSavePathHint").innerHTML = `Lưu vào: <strong style="color:#e2e8f0;font-family:Consolas,monospace">Xuất Hàng/${escapeHtml(fullRelRoot)}/${escapeHtml(relPath)}</strong>`;
      $("galleryTitleText").textContent = `🖼️ Ảnh trong folder 0000_TONG_QUAN_KIEN (${photos.length} ảnh)`;

      renderPhotoGallery(photos, "kien");
      renderBarcodePanel(null);
      return;
    }

    const item = getActiveItem();
    if (!item) {
      state.selectedId = (ship.items && ship.items.length > 0) ? ship.items[0].id : OVERVIEW_ID;
      return renderActiveWorkspace();
    }

    $("qcButtonsWrap").style.display = "inline-flex";
    $("itemFormCard").style.display = "block";
    $("overviewInfoCard").style.display = "none";

    $("activeFolderBadge").textContent = `#${item.folderId}`;
    $("activeItemTitle").textContent = `${item.code} — ${item.name}`;

    document.querySelectorAll("#qcButtonsWrap .qc-btn").forEach((btn) => {
      const qc = btn.getAttribute("data-qc");
      btn.className = "qc-btn";
      if (qc === item.status) btn.classList.add(`active-${qc}`);
    });

    const folderName = window.ReportExporter.getItemFolderName(item, ship.folderNaming);
    const photos = item.photos || [];
    const nextIdx = String(photos.length + 1).padStart(2, "0");
    const relPath = `${folderName}/anh_${nextIdx}.jpg`;
    $("cameraOverlayTag").textContent = `📁 ${relPath} • SL: ${item.actualQty ?? item.qty} ${item.unit || "cái"}`;
    $("targetSavePathHint").innerHTML = `Lưu vào: <strong style="color:#e2e8f0;font-family:Consolas,monospace">Xuất Hàng/${escapeHtml(fullRelRoot)}/${escapeHtml(relPath)}</strong>`;
    $("galleryTitleText").textContent = `🖼️ Ảnh đã lưu trong folder ${folderName} (${photos.length} ảnh)`;

    renderPhotoGallery(photos, "anh");

    $("inpFolderId").classList.remove("input-error");
    $("folderIdWarn").style.display = "none";

    setInputValueSafe("inpFolderId", item.folderId, locked);
    setInputValueSafe("inpItemCode", item.code, locked);
    setInputValueSafe("inpItemSpec", item.spec || "", locked);
    setInputValueSafe("inpItemName", item.name, locked);
    setInputValueSafe("inpItemQty", item.qty, locked);
    setInputValueSafe("inpItemActualQty", item.actualQty !== undefined ? item.actualQty : item.qty, locked);
    setInputValueSafe("inpItemUnit", item.unit || "cái", locked);
    setInputValueSafe("inpItemNote", item.note || "", locked);

    $("btnQtyMinus").disabled = locked;
    $("btnQtyPlus").disabled = locked;
    $("btnQtyMatch").disabled = locked;
    $("btnDeleteItem").disabled = locked;
    if ($("btnMobQuickDeleteItem")) $("btnMobQuickDeleteItem").disabled = locked;
    $("btnMoveItemCrate").disabled = locked;
    if ($("btnMobMoveCrateAlias")) $("btnMobMoveCrateAlias").disabled = locked;
    $("btnCapturePhoto").disabled = locked;
    $("btnAddAndCapture").disabled = locked;

    // Show summary hint on Mobile Advanced Toggle if item has custom note/spec
    const advToggle = $("btnToggleAdvFieldsMob");
    if (advToggle) {
      const hasExtra = Boolean((item.spec && item.spec.trim()) || (item.note && item.note.trim()));
      const isOpen = $("advItemFieldsWrap") && $("advItemFieldsWrap").classList.contains("mob-adv-open");
      advToggle.innerHTML = `<span>⚙️ ${isOpen ? "Thu gọn chi tiết phụ" : "Mở rộng: Mã VT, Quy cách, Ghi chú"}${hasExtra ? " <strong style='color:#0284c7'>(Đã nhập)</strong>" : ""}</span><span id="mobAdvToggleArrow">${isOpen ? "▴" : "▾"}</span>`;
    }

    renderBarcodePanel(item);
  }

  function setInputValueSafe(id, val, disabled = false) {
    const el = $(id);
    if (!el) return;
    el.disabled = disabled;
    if (document.activeElement !== el) {
      el.value = val ?? "";
    }
  }

  function renderPhotoGallery(photos, prefixName) {
    const grid = $("photoGalleryGrid");
    const selAllBtn = $("btnSelectAllPhotos");
    const batchBar = $("galleryBatchBar");

    const folderKey = `${state.currentShipment ? state.currentShipment.id : ""}::${state.selectedId || ""}`;
    if (state._lastGalleryFolderKey !== folderKey) {
      state._lastGalleryFolderKey = folderKey;
      state.selectedPhotoIndices.clear();
      state.lastClickedPhotoIdx = -1;
    }

    if (!photos || photos.length === 0) {
      state.selectedPhotoIndices.clear();
      state.lastClickedPhotoIdx = -1;
      if (selAllBtn) selAllBtn.style.display = "none";
      if (batchBar) batchBar.style.display = "none";
      grid.innerHTML = `
        <div class="empty-photos">
          <div style="margin-bottom:8px">Chưa có ảnh trong folder này. Nhấn <strong>CHỤP [Space]</strong>, kéo thả nhiều ảnh vào đây, hoặc bấm nút bên dưới:</div>
          <button type="button" class="btn btn-primary btn-sm" data-pick-multi="1">🖼️ Chọn nhiều ảnh cùng lúc từ máy</button>
        </div>
      `;
      return;
    }

    // Prune any out-of-bounds indices
    Array.from(state.selectedPhotoIndices).forEach((i) => {
      if (i < 0 || i >= photos.length) state.selectedPhotoIndices.delete(i);
    });

    const selCount = state.selectedPhotoIndices.size;
    if (selAllBtn) {
      selAllBtn.style.display = "inline-flex";
      selAllBtn.textContent = selCount === photos.length
        ? `☐ Bỏ chọn (${photos.length})`
        : `☑️ Chọn tất cả (${photos.length})`;
    }
    if (batchBar) {
      if (selCount > 0) {
        batchBar.style.display = "flex";
        $("gallerySelCountText").textContent = `☑️ Đã chọn ${selCount} / ${photos.length} ảnh`;
      } else {
        batchBar.style.display = "none";
      }
    }

    grid.innerHTML = photos.map((p, idx) => {
      const fname = `${prefixName}_${String(idx + 1).padStart(2, "0")}.jpg`;
      const who = p.capturedBy ? ` • NV: ${p.capturedBy}` : "";
      const isSelected = state.selectedPhotoIndices.has(idx);
      return `
        <div class="photo-card ${isSelected ? "selected" : ""}">
          <button type="button" class="photo-select-chk" data-sel-photo="${idx}" title="Tích chọn nhiều ảnh (Giữ Shift để chọn nhanh 1 dãy)">✓</button>
          <img src="${p.dataUrl}" alt="${fname}" data-zoom-idx="${idx}" data-zoom-name="${fname} (${escapeHtml((p.capturedAt || "") + who)})" />
          <div class="photo-card-meta">
            <span title="Chụp lúc ${escapeHtml((p.capturedAt || "") + who)}">${fname}</span>
            <div style="display:flex;gap:2px">
              <button class="photo-act-btn" data-rot-photo="${idx}" title="Xoay ảnh 90° theo chiều kim đồng hồ">↻</button>
              <button class="photo-del-btn" data-del-photo="${idx}" title="Xóa ảnh này">✕</button>
            </div>
          </div>
        </div>
      `;
    }).join("");
  }

  // Rotate sideways smartphone photo 90° clockwise
  function rotatePhoto90(dataUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalHeight;
        canvas.height = img.naturalWidth;
        const ctx = canvas.getContext("2d");
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
        resolve(canvas.toDataURL("image/jpeg", 0.88));
      };
      img.src = dataUrl;
    });
  }

  function renderBarcodePanel(item) {
    const ship = state.currentShipment;
    if (!ship) return;

    const design = ship.labelDesign || {};
    const canvas = $("barcodePreviewCanvas");
    window.BarcodeEngine.renderVehicleBarcodeCard(canvas, ship, design);

    const fullRelRoot = window.ReportExporter.getShipmentFullRelativePath(ship);
    const vehBcName = window.BarcodeEngine.getVehicleBarcodeFilename(ship);
    $("barcodeFilenameHint").textContent = `📁 ${fullRelRoot}/${vehBcName}`;

    const bType = design.barcodeType || "hybrid";
    $("wrapPayloadFormat").style.display = (bType === "qrcode") ? "none" : "block";
    $("wrapQrStyle").style.display = (bType === "code128") ? "none" : "block";
    $("wrapShowInfoText").style.display = (bType === "code128") ? "block" : "none";

    const { code128Payload, qrPayload } = window.BarcodeEngine.buildVehicleBarcodePayloads(ship, design);
    let payloadDisplay = "";
    if (bType === "code128") {
      payloadDisplay = `[Sọc Code 128 Chuyến Xe]:\n${code128Payload}`;
    } else if (bType === "qrcode") {
      payloadDisplay = `[Mã QR 2D Tổng Hợp Chuyến Xe]:\n${qrPayload}`;
    } else {
      payloadDisplay = `[Sọc Code 128 Chuyến Xe]: ${code128Payload}\n──────────────────────────\n[Mã QR 2D Tổng Hợp Chuyến Xe]:\n${qrPayload}`;
    }
    $("encodedPayloadPreview").textContent = payloadDisplay;

    const activeOrFirstItem = item || getActiveItem() || (ship.items && ship.items[0]);
    if (activeOrFirstItem) {
      $("txtPreviewTitle").textContent = `📄 File đi kèm folder #${activeOrFirstItem.folderId} (thong_tin_${activeOrFirstItem.folderId}.txt)`;
      $("txtFilePreview").textContent = window.ReportExporter.buildItemInfoTxt(activeOrFirstItem, ship);
    } else {
      $("txtPreviewTitle").textContent = `📄 Tóm tắt chuyến xe (${vehBcName})`;
      $("txtFilePreview").textContent = qrPayload;
    }
  }

  function syncDesignerControlsFromShipment() {
    if (!state.currentShipment) return;
    const validFormats = ["vehicle_summary", "vehicle_short", "vehicle_code_only"];
    const d = Object.assign({
      barcodeType: "hybrid",
      payloadFormat: "vehicle_summary",
      qrDataStyle: "lines",
      showInfoText: true
    }, state.currentShipment.labelDesign || {});
    if (!validFormats.includes(d.payloadFormat)) {
      d.payloadFormat = "vehicle_summary";
    }
    state.currentShipment.labelDesign = d;

    $("selBarcodeType").value = d.barcodeType;
    $("selPayloadFormat").value = d.payloadFormat;
    $("selQrStyle").value = d.qrDataStyle;
    $("chkShowInfoText").checked = d.showInfoText !== false;
  }

  function renderMobileItemStrip() {
    const strip = $("mobileItemStrip");
    if (!strip) return;
    const ship = state.currentShipment;
    if (!ship) {
      strip.innerHTML = `<button type="button" class="mob-item-pill add-pill" data-mob-create-ship="1">➕ Tạo Chuyến Xe Đầu Tiên</button>`;
      return;
    }

    const ovCnt = (ship.overviewPhotos || []).length;
    const ovActive = state.selectedId === OVERVIEW_ID;
    let html = `
      <button type="button" class="mob-item-pill ${ovActive ? "active" : (ovCnt > 0 ? "has-photo" : "")}" data-mob-pill-id="${OVERVIEW_ID}">
        📦 Xe (${ovCnt})
      </button>
    `;

    const items = ship.items || [];
    items.forEach((it) => {
      const pCnt = (it.photos && it.photos.length) || 0;
      const isAct = state.selectedId === it.id;
      const shortName = String(it.name || "").replace(/^Vật tư\s+/i, "").slice(0, 14);
      const cls = isAct ? "active" : (it.status === "issue" ? "is-issue" : (pCnt > 0 ? "has-photo" : ""));
      html += `
        <button type="button" class="mob-item-pill ${cls}" data-mob-pill-id="${it.id}">
          #${escapeHtml(it.folderId)}${shortName && shortName !== it.folderId ? " • " + escapeHtml(shortName) : ""} (${pCnt}📷)
        </button>
      `;
    });

    if (!ship.isLocked) {
      html += `<button type="button" class="mob-item-pill add-pill" data-mob-pill-add="1">➕ Thêm VT</button>`;
    }

    strip.innerHTML = html;
    requestAnimationFrame(() => {
      const actEl = strip.querySelector(".mob-item-pill.active");
      if (actEl && actEl.scrollIntoView) {
        actEl.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
      }
    });
  }

  function updateShutterButtonLabel() {
    const btn = $("btnCapturePhoto");
    if (!btn) return;
    if (state.mediaStream) {
      btn.innerHTML = `📸 BẤM CHỤP NGAY <span class="kbd-hint">[Space]</span>`;
    } else {
      btn.innerHTML = `📸 MỞ CAMERA TOÀN MÀN HÌNH <span class="kbd-hint">[Space]</span>`;
    }
  }

  function updateFullscreenCamHud() {
    const badge = $("fsFolderBadge");
    const nameInp = $("inpFsItemName");
    const qtyDisp = $("fsQtyDisplay");
    const minusBtn = $("btnFsQtyMinus");
    const plusBtn = $("btnFsQtyPlus");
    const thumbImg = $("fsCamThumbImg");
    const thumbEmpty = $("fsCamThumbEmpty");
    const thumbCnt = $("fsCamThumbCount");
    if (!badge || !nameInp || !qtyDisp) return;

    const ship = state.currentShipment;
    if (!ship) {
      badge.textContent = "#----";
      nameInp.value = "Chưa chọn chuyến xe";
      nameInp.disabled = true;
      qtyDisp.textContent = "—";
      if (minusBtn) minusBtn.disabled = true;
      if (plusBtn) plusBtn.disabled = true;
      if (thumbImg) thumbImg.style.display = "none";
      if (thumbEmpty) thumbEmpty.style.display = "inline";
      if (thumbCnt) thumbCnt.textContent = "0";
      return;
    }

    const locked = Boolean(ship.isLocked);
    if (state.selectedId === OVERVIEW_ID) {
      const isAutoFirst = (!ship.items || ship.items.length === 0) && !state.explicitOverviewClick;
      badge.textContent = isAutoFirst ? "#0001" : "#0000";
      if (document.activeElement !== nameInp) {
        nameInp.value = isAutoFirst ? "Bấm chụp sẽ tự tạo Vật tư #0001" : "0000_TONG_QUAN_KIEN (Ảnh tổng quan xe)";
      }
      nameInp.disabled = true;
      qtyDisp.textContent = isAutoFirst ? "1 cái" : "Tổng quan";
      if (minusBtn) minusBtn.disabled = true;
      if (plusBtn) plusBtn.disabled = true;

      const ovPhotos = ship.overviewPhotos || [];
      if (thumbCnt) thumbCnt.textContent = String(ovPhotos.length);
      if (ovPhotos.length > 0 && thumbImg) {
        thumbImg.src = ovPhotos[ovPhotos.length - 1].dataUrl;
        thumbImg.style.display = "block";
        if (thumbEmpty) thumbEmpty.style.display = "none";
      } else {
        if (thumbImg) thumbImg.style.display = "none";
        if (thumbEmpty) thumbEmpty.style.display = "inline";
      }
      return;
    }

    const item = getActiveItem();
    if (!item) return;

    badge.textContent = `#${item.folderId}`;
    nameInp.disabled = locked;
    if (document.activeElement !== nameInp) {
      nameInp.value = item.name || "";
    }
    const act = (item.actualQty !== undefined && item.actualQty !== "") ? item.actualQty : item.qty;
    qtyDisp.textContent = `${act} ${item.unit || "cái"}`;
    if (minusBtn) minusBtn.disabled = locked;
    if (plusBtn) plusBtn.disabled = locked;

    const photos = item.photos || [];
    if (thumbCnt) thumbCnt.textContent = String(photos.length);
    if (photos.length > 0 && thumbImg) {
      thumbImg.src = photos[photos.length - 1].dataUrl;
      thumbImg.style.display = "block";
      if (thumbEmpty) thumbEmpty.style.display = "none";
    } else {
      if (thumbImg) thumbImg.style.display = "none";
      if (thumbEmpty) thumbEmpty.style.display = "inline";
    }
  }

  function setCameraFullscreen(enable, fromPopState = false) {
    const card = $("cameraCard");
    const fsBtn = $("btnToggleCamFullscreen");
    const active = Boolean(enable && state.mediaStream);
    state.camFullscreen = active;

    if (card) card.classList.toggle("cam-fullscreen", active);
    if (fsBtn) {
      fsBtn.style.display = state.mediaStream ? "inline-flex" : "none";
      fsBtn.textContent = active ? "🗗 Thu nhỏ" : "⛶ Toàn màn";
    }
    if ($("btnToggleCamera")) {
      $("btnToggleCamera").textContent = state.mediaStream
        ? (active ? "✕ Đóng Cam" : "⏹️ Tắt Cam")
        : "📷 Bật Cam";
    }

    if (active) {
      updateFullscreenCamHud();
      if (!state._pushedFsHistory) {
        try {
          window.history.pushState({ xuatHangFsCam: true }, "");
          state._pushedFsHistory = true;
        } catch (_) {}
      }
    } else if (state._pushedFsHistory) {
      state._pushedFsHistory = false;
      if (!fromPopState && window.history.state && window.history.state.xuatHangFsCam) {
        try { window.history.back(); } catch (_) {}
      }
    }
  }

  function renderAll() {
    renderShipmentSelector();
    renderStats();
    renderFolderTree();
    renderMobileItemStrip();
    renderActiveWorkspace();
    updateLiveTimemarkDetails();
    updateFullscreenCamHud();
    updateShutterButtonLabel();
  }

  // ======================= CAMERA, TORCH, SCANNER & CAPTURE =======================

  async function listCameras() {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cams = devices.filter((d) => d.kind === "videoinput");
      const sel = $("cameraDeviceSelect");
      if (cams.length > 1) {
        sel.innerHTML = cams.map((c, idx) => `<option value="${c.deviceId}">${escapeHtml(c.label || "Camera " + (idx + 1))}</option>`).join("");
        if (state.selectedDeviceId) sel.value = state.selectedDeviceId;
        sel.style.display = "inline-block";
        $("btnSwitchFacing").style.display = "inline-flex";
      } else {
        sel.style.display = "none";
        $("btnSwitchFacing").style.display = "none";
      }
    } catch (_) {}
  }

  async function startCamera(deviceId = "", switchingLens = false) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if ($("modalCamPermission")) $("modalCamPermission").classList.add("open");
      else showToast("Trình duyệt không hỗ trợ Camera Web — Hãy bấm '📱 Cam Gốc' để chụp.", "error");
      return false;
    }
    const keepFullscreen = switchingLens && state.camFullscreen;
    stopCamera({ switchingLens: keepFullscreen });
    try {
      const attempts = [];
      if (deviceId) {
        attempts.push({ video: { deviceId: { exact: deviceId }, width: { ideal: 1600 }, height: { ideal: 1080 } }, audio: false });
      }
      attempts.push({ video: { facingMode: state.facingMode, width: { ideal: 1600 }, height: { ideal: 1080 } }, audio: false });
      attempts.push({ video: { facingMode: state.facingMode }, audio: false });
      attempts.push({ video: true, audio: false });

      let stream = null;
      let lastErr = null;
      for (let i = 0; i < attempts.length; i++) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(attempts[i]);
          if (stream) break;
        } catch (e) {
          lastErr = e;
          const errName = String((e && e.name) || "");
          const errMsg = String((e && e.message) || "");
          // If permission is explicitly denied, don't loop remaining attempts (avoids multiple prompts)
          if (errName === "NotAllowedError" || errName === "PermissionDeniedError" || /permission|denied|not allowed/i.test(errMsg)) {
            break;
          }
        }
      }

      if (!stream) {
        throw lastErr || new Error("Không kết nối được ống kính Camera");
      }

      if ($("modalCamPermission")) $("modalCamPermission").classList.remove("open");
      state.mediaStream = stream;
      state.torchOn = false;
      const video = $("cameraVideo");
      video.srcObject = stream;
      await video.play();

      $("cameraViewport").classList.add("streaming");
      $("cameraPlaceholder").style.display = "none";
      $("btnToggleCamera").classList.replace("btn-primary", "btn-danger-outline");
      // Automatically expand Live Camera to Full-Screen!
      setCameraFullscreen(switchingLens ? keepFullscreen || true : true);
      updateShutterButtonLabel();

      const track = stream.getVideoTracks()[0];
      if (track) {
        if (track.getSettings) state.selectedDeviceId = track.getSettings().deviceId || "";
        if (track.getCapabilities) {
          const caps = track.getCapabilities();
          $("btnToggleTorch").style.display = caps && caps.torch ? "inline-flex" : "none";
        }
      }
      await listCameras();
      return true;
    } catch (err) {
      setCameraFullscreen(false);
      const eName = String((err && err.name) || "");
      const eMsg = String((err && err.message) || "");
      const isPerm = eName === "NotAllowedError" || eName === "PermissionDeniedError" || /permission|denied|not allowed/i.test(eMsg);
      if (isPerm && $("modalCamPermission")) {
        $("modalCamPermission").classList.add("open");
      } else if (eName === "NotFoundError" || /not found|device/i.test(eMsg)) {
        showToast("Thiết bị không có Webcam trực tiếp — Hãy dùng nút '📱 Cam Gốc' hoặc '🖼️ Chọn Nhiều Ảnh'.", "error");
      } else {
        showToast("Không mở được Cam trực tiếp — Hãy dùng nút '📱 Cam Gốc' bên dưới.", "error");
      }
      return false;
    }
  }

  function stopCamera(opts = {}) {
    const { fromPopState = false, switchingLens = false } = opts;
    state.scanningBarcode = false;
    state.torchOn = false;
    if (state.mediaStream) {
      state.mediaStream.getTracks().forEach((t) => t.stop());
      state.mediaStream = null;
    }
    const video = $("cameraVideo");
    if (video) video.srcObject = null;
    $("cameraViewport").classList.remove("streaming");
    $("cameraPlaceholder").style.display = "block";
    $("btnToggleCamera").textContent = "📷 Bật Cam";
    $("btnToggleCamera").classList.remove("btn-danger-outline");
    $("btnToggleCamera").classList.add("btn-primary");
    $("btnToggleTorch").style.display = "none";
    if (!switchingLens) {
      setCameraFullscreen(false, fromPopState);
    }
    updateShutterButtonLabel();
  }

  async function toggleTorch() {
    if (!state.mediaStream) return;
    const track = state.mediaStream.getVideoTracks()[0];
    if (!track || !track.applyConstraints) return;
    try {
      state.torchOn = !state.torchOn;
      await track.applyConstraints({ advanced: [{ torch: state.torchOn }] });
      $("btnToggleTorch").textContent = state.torchOn ? "🔦 Tắt Flash" : "🔦 Flash";
    } catch (_) {
      showToast("Thiết bị không hỗ trợ điều khiển Flash từ trình duyệt.", "error");
    }
  }

  function pickBestDetectedBarcode(codes) {
    if (!codes || !codes.length) return "";
    const qr = codes.find((c) => c && String(c.format || "").toLowerCase().includes("qr") && String(c.rawValue || "").trim());
    if (qr) return String(qr.rawValue).trim();
    const sorted = codes
      .map((c) => String((c && c.rawValue) || "").trim())
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    return sorted[0] || "";
  }

  function normScanSlug(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function isVehicleBarcodeString(raw) {
    const s = String(raw || "").trim();
    if (!s) return false;
    if (/XE\s*:/i.test(s) && (/Ngày\s*:/i.test(s) || /Tổng\s*:/i.test(s))) return true;
    if (/\|\d+\s*VT\|(?:SL|TONG)\s*:/i.test(s)) return true;
    if (s.startsWith("{") && s.includes('"xe"') && (s.includes('"vat_tu"') || s.includes('"tong_sl"'))) return true;
    if (/drive\.google\.com\/drive\/folders\//i.test(s)) return true;
    return false;
  }

  function findMatchingVehicleSummary(raw) {
    const cleanRaw = String(raw || "").trim();
    if (!cleanRaw || !state.summaries.length) return null;
    const lowerRaw = cleanRaw.toLowerCase();

    // 1. Direct Google Drive folder ID match inside QR
    const driveMatch = cleanRaw.match(/drive\.google\.com\/drive\/folders\/([A-Za-z0-9_-]+)/i);
    if (driveMatch && driveMatch[1]) {
      const fid = driveMatch[1];
      const byDrive = state.summaries.find((s) => s.driveShipmentFolderId === fid || (s.driveShipmentFolderUrl && s.driveShipmentFolderUrl.includes(fid)));
      if (byDrive) return byDrive;
    }

    // 2. Direct Code 128 payload match against every shipment summary
    for (let i = 0; i < state.summaries.length; i++) {
      const s = state.summaries[i];
      for (const fmt of ["vehicle_summary", "vehicle_short", "vehicle_code_only"]) {
        const p = window.BarcodeEngine.buildVehicleBarcodePayloads(
          Object.assign({}, s, { items: Array.from({ length: s.itemCount || 0 }, () => ({ qty: 0 })) }),
          { payloadFormat: fmt }
        ).code128Payload.toLowerCase();
        // Compare either full string or prefix before |NVT|SL:
        const prefixBeforeCount = p.split(/\|\d+vt\|/i)[0];
        if (lowerRaw === p || (prefixBeforeCount && prefixBeforeCount.length >= 4 && lowerRaw.startsWith(prefixBeforeCount + "|"))) {
          return s;
        }
      }
    }

    // 3. Parse structured vehicle fields (QR lines / JSON / Pipe)
    let veh = "";
    let code = "";
    let date = "";
    let group = "";

    if (/XE\s*:/i.test(cleanRaw)) {
      const mVeh = cleanRaw.match(/XE\s*:\s*([^\n\r(]+)(?:\(([^)\n\r]+)\))?/i);
      if (mVeh) {
        veh = (mVeh[1] || "").trim();
        code = (mVeh[2] || "").trim();
      }
      const mDate = cleanRaw.match(/Ngày\s*:\s*(\d{4}-\d{2}-\d{2})/i);
      if (mDate) date = mDate[1];
      const mGrp = cleanRaw.match(/(?:Công trình|Ghi chú)\s*:\s*([^\n\r]+)/i);
      if (mGrp) group = mGrp[1].trim();
    } else if (cleanRaw.startsWith("{")) {
      try {
        const obj = JSON.parse(cleanRaw);
        veh = String(obj.xe || "").trim();
        code = String(obj.kien || "").trim();
        date = String(obj.ngay || "").trim();
        group = String(obj.phan_loai || "").trim();
      } catch (_) {}
    } else if (cleanRaw.includes("|")) {
      const parts = cleanRaw.split("|").map((p) => p.trim());
      if (/^\d{4}-\d{2}-\d{2}$/.test(parts[0])) {
        date = parts[0];
        group = parts[1] || "";
        veh = parts[2] || "";
      } else if (parts.length >= 3 && /^\d+vt$/i.test(parts[2])) {
        group = parts[0] || "";
        veh = parts[1] || "";
      }
    }

    const nVeh = normScanSlug(veh);
    const nCode = normScanSlug(code);
    const nGroup = normScanSlug(group);
    const nFull = normScanSlug(cleanRaw);

    let best = null;
    let bestScore = 0;
    state.summaries.forEach((s) => {
      let score = 0;
      const sVeh = normScanSlug(s.vehicle || s.code);
      const sCode = normScanSlug(s.code);
      const sGrp = normScanSlug(s.project || s.shipmentNote || s.customer);

      if (nVeh && sVeh) {
        if (sVeh === nVeh) score += 6;
        else if (sVeh.includes(nVeh) || nVeh.includes(sVeh)) score += 3;
      } else if (!nVeh && sVeh && sVeh.length >= 3 && nFull === sVeh) {
        score += 5;
      }
      if (nCode && sCode && sCode === nCode) score += 3;
      if (date && s.date === date) score += 2;
      if (nGroup && sGrp && (sGrp === nGroup || sGrp.includes(nGroup))) score += 2;

      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    });

    return bestScore >= 5 ? best : null;
  }

  function openScannedVehicleModal(ship, rawDecodedText) {
    state.lastScannedShipment = ship || null;
    state.lastScannedRawText = String(rawDecodedText || "").trim();
    $("scannedVehicleRawBox").textContent = state.lastScannedRawText || "(Trống)";

    if (!ship) {
      $("scannedVehicleModalTitle").textContent = "✅ Đã Giải Mã Nội Dung Mã Vạch / QR Chuyến Xe";
      $("scannedVehicleSummaryCards").innerHTML = `
        <div class="crate-stat-box" style="grid-column:1/-1">
          <span>Trạng thái dữ liệu trên máy</span>
          <strong style="color:#0369a1">Mã vạch hợp lệ — Xem toàn bộ nội dung danh sách vật tư giải mã bên dưới</strong>
        </div>
      `;
      $("scannedVehicleActionsBar").innerHTML = "";
      $("scannedVehicleTableWrap").style.display = "none";
      $("modalScannedVehicle").classList.add("open");
      return;
    }

    $("scannedVehicleTableWrap").style.display = "block";
    const gInfo = window.ReportExporter.getProjectOrNoteDisplay(ship);
    const vehTitle = ship.vehicle ? `${ship.vehicle} (${ship.code})` : ship.code;
    const items = ship.items || [];
    const pCnt = items.filter((i) => i.photos && i.photos.length > 0).length;
    const totalQty = items.reduce((acc, it) => {
      const q = (it.actualQty !== undefined && it.actualQty !== "") ? Number(it.actualQty) : (Number(it.qty) || 0);
      return acc + (Number.isFinite(q) ? q : 0);
    }, 0);

    $("scannedVehicleModalTitle").textContent = `✅ Đã Quét Trúng Xe: ${vehTitle}`;
    $("scannedVehicleSummaryCards").innerHTML = `
      <div class="crate-stat-box"><span>🚚 Chuyến Xe / Kiện</span><strong>${escapeHtml(vehTitle)}</strong></div>
      <div class="crate-stat-box"><span>${gInfo.prefixIcon} ${gInfo.hasProject ? "Công trình" : "Ghi chú"}</span><strong style="color:var(--primary)">${escapeHtml(gInfo.label)}</strong></div>
      <div class="crate-stat-box"><span>📅 Ngày &amp; NV Xuất</span><strong>${escapeHtml(ship.date || "—")}${ship.staff ? " • " + escapeHtml(ship.staff) : ""}</strong></div>
      <div class="crate-stat-box"><span>📦 Tổng Vật Tư &amp; SL</span><strong style="color:var(--success)">${items.length} VT (SL: ${totalQty}) • 📷 ${pCnt}/${items.length}</strong></div>
    `;

    let actHtml = `<button type="button" class="btn btn-dark btn-sm" data-scan-handover="1">📄 Xem Biên Bản Bàn Giao Đầy Đủ</button>`;
    if (ship.driveShipmentFolderUrl) {
      actHtml = `<a href="${escapeHtml(ship.driveShipmentFolderUrl)}" target="_blank" rel="noopener" class="btn btn-drive btn-sm" style="text-decoration:none">☁️ Mở Folder Ảnh Trên Google Drive ↗</a>` + actHtml;
    }
    $("scannedVehicleActionsBar").innerHTML = actHtml;
    const btnHo = $("scannedVehicleActionsBar").querySelector("[data-scan-handover]");
    if (btnHo) {
      btnHo.onclick = () => window.ReportExporter.openHandoverPreview(ship);
    }

    const tbody = $("scannedVehicleItemsBody");
    if (!items.length) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:18px;color:var(--text-light)">Chuyến xe này hiện có 0 danh mục vật tư.</td></tr>`;
    } else {
      tbody.innerHTML = items.map((it, idx) => {
        const photos = it.photos || [];
        const thumb = photos[0]
          ? `<img src="${photos[0].dataUrl}" data-scan-zoom="${idx}" alt="Ảnh" style="width:62px;height:46px;object-fit:cover;border-radius:5px;border:1px solid #cbd5e1;cursor:zoom-in" title="Chạm xem ${photos.length} ảnh phóng to" />`
          : `<span style="font-size:11px;color:#94a3b8">Chưa chụp</span>`;
        const act = it.actualQty !== undefined && it.actualQty !== "" ? it.actualQty : it.qty;
        const qcBadge = it.status === "ok"
          ? `<span style="background:#dcfce7;color:#166534;padding:2px 7px;border-radius:99px;font-size:10.5px;font-weight:700">ĐẠT</span>`
          : (it.status === "issue"
              ? `<span style="background:#fee2e2;color:#991b1b;padding:2px 7px;border-radius:99px;font-size:10.5px;font-weight:700">LỖI/THIẾU</span>`
              : `<span style="background:#e2e8f0;color:#475569;padding:2px 7px;border-radius:99px;font-size:10.5px;font-weight:700">CHỜ</span>`);

        return `
          <tr>
            <td style="font-family:Consolas,monospace;font-weight:800">#${escapeHtml(it.folderId)}</td>
            <td style="text-align:center">${thumb}${photos.length > 1 ? `<div style="font-size:10px;color:#0284c7;font-weight:700">+${photos.length - 1} ảnh</div>` : ""}</td>
            <td>
              <div style="font-weight:700">${escapeHtml(it.name)}</div>
              <div style="font-size:11.5px;color:#475569;font-family:Consolas,monospace">Mã: ${escapeHtml(it.code)}${it.spec ? " • " + escapeHtml(it.spec) : ""}</div>
              ${it.note ? `<div style="font-size:11px;color:#b45309">${escapeHtml(it.note)}</div>` : ""}
            </td>
            <td style="text-align:center;font-weight:800">${escapeHtml(act)} / ${escapeHtml(it.qty)} ${escapeHtml(it.unit || "cái")}</td>
            <td style="text-align:center">${qcBadge}</td>
            <td style="text-align:right">
              <button type="button" class="btn btn-primary btn-sm" data-scan-open-item="${it.id}">🎯 Mở</button>
            </td>
          </tr>
        `;
      }).join("");
    }

    $("modalScannedVehicle").classList.add("open");
  }

  async function scanBarcodeFromCamera() {
    if (typeof window.BarcodeDetector === "undefined") {
      showToast("Trình duyệt chưa hỗ trợ quét qua Camera (Hãy dùng Chrome hoặc gõ/bắn súng USB vào ô Tìm kiếm [F2]).", "info");
      $("searchInput").focus();
      return;
    }
    if (!state.mediaStream) {
      await startCamera(state.selectedDeviceId);
      if (!state.mediaStream) return;
    }
    if (state.scanningBarcode) {
      state.scanningBarcode = false;
      $("btnScanBarcodeCam").textContent = "🔍 Quét Mã";
      return;
    }

    state.scanningBarcode = true;
    $("btnScanBarcodeCam").textContent = "⏳ Đưa mã vào...";
    showToast("Đưa Mã vạch / QR Chuyến xe (hoặc mã vật tư) vào khung Camera!", "info");

    const detector = new window.BarcodeDetector();
    const video = $("cameraVideo");

    const loop = async () => {
      if (!state.scanningBarcode || !state.mediaStream) {
        $("btnScanBarcodeCam").textContent = "🔍 Quét Mã";
        return;
      }
      try {
        if (video.readyState >= 2) {
          const codes = await detector.detect(video);
          const raw = pickBestDetectedBarcode(codes);
          if (raw) {
            state.scanningBarcode = false;
            $("btnScanBarcodeCam").textContent = "🔍 Quét Mã";
            await jumpToItemByScannedCode(raw);
            return;
          }
        }
      } catch (_) {}
      setTimeout(loop, 250);
    };
    loop();
  }

  async function jumpToItemByScannedCode(raw) {
    const rawStr = String(raw || "").trim();
    if (!rawStr) return;

    // 1. Check if scanned code is a Vehicle Master Barcode (QR or Code 128)!
    let matchedVeh = findMatchingVehicleSummary(rawStr);
    const looksLikeVehicle = isVehicleBarcodeString(rawStr);

    if (!matchedVeh && looksLikeVehicle && window.GDriveSync && window.GDriveSync.isConfigured()) {
      showToast("☁️ Đang tra cứu chuyến xe vừa quét trên Google Drive...", "info");
      await syncBidirectionalWithDrive({ pushUnsynced: false, pullRemote: true, quiet: true });
      matchedVeh = findMatchingVehicleSummary(rawStr);
    }

    if (matchedVeh) {
      await loadAndSwitchShipment(matchedVeh.id);
      playBeep(1180, 120);
      showToast(`🚚 Đã quét trúng chuyến xe: ${matchedVeh.vehicle || matchedVeh.code} (${matchedVeh.itemCount} vật tư)!`, "success");
      openScannedVehicleModal(state.currentShipment, rawStr);
      return;
    }

    if (looksLikeVehicle) {
      playBeep(1180, 120);
      showToast("✅ Đã giải mã thành công Mã vạch Chuyến xe!", "success");
      openScannedVehicleModal(null, rawStr);
      return;
    }

    // 2. Check individual items inside the active vehicle
    const clean = rawStr.toLowerCase();
    const firstToken = clean.split("|")[0].trim();
    if (state.currentShipment) {
      const items = state.currentShipment.items || [];
      const found = items.find((it) => {
        const c = String(it.code || "").toLowerCase();
        const f = String(it.folderId || "").toLowerCase();
        const sp = String(it.spec || "").toLowerCase();
        return (c && (c === clean || c === firstToken)) || f === clean || (sp && sp === clean);
      });
      if (found) {
        state.selectedId = found.id;
        state.expandedIds.add(found.id);
        playBeep(1180, 110);
        showToast(`🎯 Đã quét trúng vật tư: #${found.folderId} — ${found.code} (${found.name})`, "success");
        renderAll();
        speakItemAloud(found);
        return;
      }
    }

    // 3. Cross-vehicle search: find item in ANY other vehicle on this machine!
    for (let sIdx = 0; sIdx < state.summaries.length; sIdx++) {
      const sum = state.summaries[sIdx];
      const hit = (sum.itemIndex || []).find((it) => {
        const c = String(it.code || "").toLowerCase();
        const sp = String(it.spec || "").toLowerCase();
        return (c && (c === clean || c === firstToken)) || (sp && sp === clean);
      });
      if (hit) {
        await loadAndSwitchShipment(sum.id);
        state.selectedId = hit.itemId;
        state.expandedIds.add(hit.itemId);
        playBeep(1180, 110);
        renderAll();
        showToast(`🎯 Tìm thấy ở xe ${sum.vehicle || sum.code}: #${hit.folderId} — ${hit.name}`, "success");
        return;
      }
    }

    playBeep(360, 150);
    showToast(`Không tìm thấy xe hoặc vật tư khớp mã "${rawStr.replace(/\s+/g, " ").slice(0, 40)}".`, "error");
  }

  function stampWatermarkAndCompress(sourceEl, srcW, srcH, captureDateObj, targetOverride = null) {
    const MAX_DIM = 1600;
    let w = srcW;
    let h = srcH;
    if (w > MAX_DIM || h > MAX_DIM) {
      const ratio = Math.min(MAX_DIM / w, MAX_DIM / h);
      w = Math.round(w * ratio);
      h = Math.round(h * ratio);
    }

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(sourceEl, 0, 0, w, h);

    const shouldStamp = targetOverride && typeof targetOverride.enableWatermark === "boolean"
      ? targetOverride.enableWatermark
      : Boolean($("chkWatermark") && $("chkWatermark").checked);

    if (shouldStamp && state.currentShipment) {
      const ship = state.currentShipment;
      const item = targetOverride ? (targetOverride.isOverview ? null : targetOverride.item) : getActiveItem();
      const clock = getTimemarkClockParts(captureDateObj || new Date());

      // Scale proportional to image dimensions so Timemark always looks crisp
      const scale = Math.max(0.68, Math.min(1.35, Math.min(w, h) / 960));
      const padX = Math.round(22 * scale);
      const padBottom = Math.round(18 * scale);
      const blockH = Math.round(148 * scale);
      const blockY = h - blockH - padBottom;

      // Smooth dark gradient backdrop behind Timemark
      const grad = ctx.createLinearGradient(0, h - blockH - padBottom * 2, 0, h);
      grad.addColorStop(0, "rgba(2, 6, 23, 0)");
      grad.addColorStop(0.28, "rgba(2, 6, 23, 0.58)");
      grad.addColorStop(1, "rgba(2, 6, 23, 0.86)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, h - blockH - padBottom * 2, w, blockH + padBottom * 2);

      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
      ctx.shadowBlur = Math.round(4 * scale);
      ctx.shadowOffsetX = 1;
      ctx.shadowOffsetY = 1;

      // 1. Top Row of Timemark: Large HH:MM:SS + Divider + DD/MM/YYYY & Weekday + Verified Badge
      const clockFontPx = Math.round(40 * scale);
      ctx.font = `900 ${clockFontPx}px "Segoe UI", Arial, sans-serif`;
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(clock.timeStr, padX, blockY);

      const timeW = ctx.measureText(clock.timeStr).width;
      const divX = padX + timeW + Math.round(14 * scale);

      // Vertical white divider next to big clock
      ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
      ctx.fillRect(divX, blockY + Math.round(4 * scale), Math.max(2, Math.round(2.5 * scale)), Math.round(34 * scale));

      const dateX = divX + Math.round(12 * scale);
      ctx.font = `800 ${Math.round(16 * scale)}px "Segoe UI", Arial, sans-serif`;
      ctx.fillStyle = "#f8fafc";
      ctx.fillText(clock.dateViStr, dateX, blockY + Math.round(2 * scale));

      ctx.font = `700 ${Math.round(14.5 * scale)}px "Segoe UI", Arial, sans-serif`;
      ctx.fillStyle = "#fde047";
      ctx.fillText(clock.weekdayStr, dateX, blockY + Math.round(21 * scale));

      // Amber "✓ TIMEMARK XUẤT KHO" badge
      const dateW = Math.max(
        ctx.measureText(clock.dateViStr).width,
        ctx.measureText(clock.weekdayStr).width
      );
      const badgeX = dateX + dateW + Math.round(18 * scale);
      const badgeText = "✓ TIMEMARK XUẤT KHO";
      ctx.font = `900 ${Math.round(12.5 * scale)}px "Segoe UI", Arial, sans-serif`;
      const bTextW = ctx.measureText(badgeText).width;
      const bW = bTextW + Math.round(16 * scale);
      const bH = Math.round(23 * scale);
      const bY = blockY + Math.round(8 * scale);

      ctx.shadowBlur = 0;
      ctx.fillStyle = "#f59e0b";
      ctx.fillRect(badgeX, bY, bW, bH);
      ctx.fillStyle = "#0f172a";
      ctx.textBaseline = "middle";
      ctx.fillText(badgeText, badgeX + Math.round(8 * scale), bY + bH / 2 + 1);

      // 2. Details Box with Signature Timemark Amber Vertical Strip on the left
      ctx.shadowBlur = Math.round(4 * scale);
      const stripY = blockY + Math.round(50 * scale);
      const stripH = Math.round(86 * scale);
      const stripW = Math.max(4, Math.round(5 * scale));
      ctx.fillStyle = "#f59e0b";
      ctx.fillRect(padX, stripY, stripW, stripH);

      const textX = padX + stripW + Math.round(12 * scale);
      const maxTextW = w - textX - padX;
      ctx.textBaseline = "top";

      // Line 1: Construction Project (or Note if no project) + Vehicle / Crate
      const gInfo = window.ReportExporter.getProjectOrNoteDisplay(ship);
      const headingTag = gInfo.hasProject ? `Công trình: ${gInfo.label}` : `Ghi chú: ${gInfo.label}`;
      const veh = ship.vehicle ? `${ship.vehicle} (${ship.code})` : ship.code;
      ctx.font = `800 ${Math.round(18 * scale)}px "Segoe UI", Arial, sans-serif`;
      ctx.fillStyle = "#fde047";
      ctx.fillText(fitCanvasText(ctx, `${headingTag}   •   ${veh}`, maxTextW), textX, stripY + Math.round(1 * scale));

      // Line 2: Item Folder, Code, Name & Quantity
      let line2 = "";
      let fileRel = "";
      if (item) {
        const actual = item.actualQty !== undefined && item.actualQty !== "" ? item.actualQty : item.qty;
        const folderName = window.ReportExporter.getItemFolderName(item, ship.folderNaming);
        const pNum = (targetOverride && targetOverride.nextPhotoNum) ? targetOverride.nextPhotoNum : ((item.photos || []).length + 1);
        const nextIdx = String(pNum).padStart(2, "0");
        fileRel = `${folderName}/anh_${nextIdx}.jpg`;
        line2 = `Vật tư #${item.folderId} [${item.code}]: ${item.name}   —   SL: ${actual} ${item.unit || "cái"}`;
      } else {
        const ovNum = (targetOverride && targetOverride.nextPhotoNum) ? targetOverride.nextPhotoNum : ((ship.overviewPhotos || []).length + 1);
        const nextOv = String(ovNum).padStart(2, "0");
        fileRel = `0000_TONG_QUAN_KIEN/kien_${nextOv}.jpg`;
        line2 = `Hạng mục: 0000_TONG_QUAN_KIEN (Ảnh tổng thể xe / kiện hàng)`;
      }
      ctx.font = `800 ${Math.round(17.5 * scale)}px "Segoe UI", Arial, sans-serif`;
      ctx.fillStyle = "#ffffff";
      ctx.fillText(fitCanvasText(ctx, line2, maxTextW), textX, stripY + Math.round(31 * scale));

      // Line 3: Operator, Warehouse/GPS Location & Folder File Path
      const op = state.operatorName || ship.staff || "";
      const loc = state.timemarkLoc || "Kho Xuất Hàng";
      const line3 = `${op ? "NV xuất: " + op + "   |   " : ""}Địa điểm: ${loc}   |   Lưu: ${fileRel}`;
      ctx.font = `600 ${Math.round(14.5 * scale)}px Consolas, "Segoe UI", sans-serif`;
      ctx.fillStyle = "#cbd5e1";
      ctx.fillText(fitCanvasText(ctx, line3, maxTextW), textX, stripY + Math.round(62 * scale));

      ctx.restore();
    }

    return canvas.toDataURL("image/jpeg", 0.88);
  }

  function fitCanvasText(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    let s = text;
    while (s.length > 1 && ctx.measureText(s + "...").width > maxW) {
      s = s.slice(0, -1);
    }
    return s + "...";
  }

  async function saveCapturedDataUrl(dataUrl, ts) {
    if (!checkNotLocked()) return;
    const ship = state.currentShipment;
    if (!ship) return;

    // FIX USER UX BUG: If crate starts with 0 items and user didn't explicitly pick 0000_TONG_QUAN_KIEN,
    // auto-create item #0001 instead of dumping item photo into 0000_TONG_QUAN_KIEN!
    if (state.selectedId === OVERVIEW_ID && (!ship.items || ship.items.length === 0) && !state.explicitOverviewClick) {
      quickAddOneItem(true);
    }

    const photoRecord = {
      dataUrl,
      capturedAt: ts,
      capturedBy: state.operatorName || ship.staff || ""
    };

    if (state.selectedId === OVERVIEW_ID) {
      ship.overviewPhotos = ship.overviewPhotos || [];
      ship.overviewPhotos.push(photoRecord);
      ship.overviewDriveSynced = false;
      state.expandedIds.add(OVERVIEW_ID);
      await persistCurrentShipment(true);
      renderAll();

      if (state.dirHandle) {
        try { await window.ReportExporter.syncOverviewToDisk(state.dirHandle, ship); } catch (_) {}
      }
      if (window.GDriveSync && window.GDriveSync.isConfigured()) {
        window.GDriveSync.enqueueAutoUpload(ship, null);
      }
      showToast("📸 Đã lưu ảnh tổng quan kiện hàng!", "success");
      return;
    }

    const item = getActiveItem();
    if (!item) return;

    item.photos = item.photos || [];
    item.photos.push(photoRecord);
    item.driveSynced = false;
    state.expandedIds.add(item.id);

    if (item.status === "pending") {
      const req = Number(item.qty) || 0;
      const act = item.actualQty !== undefined && item.actualQty !== "" ? Number(item.actualQty) : req;
      item.status = act < req ? "issue" : "ok";
    }

    await persistCurrentShipment(true);
    playBeep(940, 90);

    const folderName = window.ReportExporter.getItemFolderName(item, ship.folderNaming);
    const imgIdx = String(item.photos.length).padStart(2, "0");

    if (state.dirHandle) {
      try { await window.ReportExporter.syncSingleItemToDisk(state.dirHandle, ship, item); } catch (_) {}
    }
    if (window.GDriveSync && window.GDriveSync.isConfigured()) {
      window.GDriveSync.enqueueAutoUpload(ship, item);
    }

    showToast(`📸 Đã lưu ${folderName}/anh_${imgIdx}.jpg`, "success");

    if ($("chkAutoAdvance") && $("chkAutoAdvance").checked) {
      renderAll();
      const items = ship.items || [];
      const idx = items.findIndex((i) => i.id === item.id);
      if (idx >= 0 && idx === items.length - 1) {
        showToast("📌 Đã tới vật tư cuối! Nhấn [Shift+Space] thêm món mới & chụp, hoặc 🔒 Chốt Kiện.", "info");
      } else {
        setTimeout(() => selectAdjacentItem(1), 240);
      }
    } else {
      renderAll();
    }
  }

  async function captureFromCamera(createNewItemFirst = false) {
    if (!state.currentShipment) {
      showToast("Hãy tạo Chuyến xe / Công trình đầu tiên trước khi chụp ảnh!", "info");
      $("btnNewShipment").click();
      return;
    }
    if (!checkNotLocked()) return;

    // Seamless Mobile Fallback: If opened on smartphone via LAN HTTP where WebRTC getUserMedia is restricted,
    // automatically open the smartphone's native hardware Camera app (with full Flash & Macro focus) and stamp Timemark!
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (createNewItemFirst) {
        quickAddOneItem(true);
      }
      $("fileNativeCamera").click();
      return;
    }

    if (!state.mediaStream) {
      state._pendingNewItemForCam = Boolean(createNewItemFirst);
      const opened = await startCamera(state.selectedDeviceId);
      if (!opened) {
        return;
      }
      state._pendingNewItemForCam = false;
      if (createNewItemFirst) {
        quickAddOneItem(true);
      }
      showToast("📸 Đã mở Camera toàn màn hình! Chạm nút chụp để lưu ảnh.", "info");
      return;
    }

    const video = $("cameraVideo");
    if (!video.videoWidth || !video.videoHeight) {
      showToast("Camera đang lấy nét, thử lại sau 1 giây.", "info");
      return;
    }

    if (createNewItemFirst) {
      quickAddOneItem(true);
    }

    const flash = $("flashEffect");
    flash.classList.add("active");
    setTimeout(() => flash.classList.remove("active"), 150);

    const nowObj = new Date();
    const ts = formatTimestamp(nowObj);
    const dataUrl = stampWatermarkAndCompress(video, video.videoWidth, video.videoHeight, nowObj);
    await saveCapturedDataUrl(dataUrl, ts);
  }

  function extractValidImageFiles(fileList) {
    return Array.from(fileList || []).filter((f) =>
      f && ((f.type && f.type.startsWith("image/")) || /\.(jpe?g|png|webp|bmp|gif)$/i.test(f.name || ""))
    );
  }

  function cleanupBatchUploadEntries() {
    (state.batchUploadEntries || []).forEach((ent) => {
      if (ent && ent.thumbUrl) {
        try { URL.revokeObjectURL(ent.thumbUrl); } catch (_) {}
      }
    });
    state.batchUploadEntries = [];
    if ($("batchImportProgressWrap")) $("batchImportProgressWrap").style.display = "none";
    if ($("btnImportAllToCurrent")) $("btnImportAllToCurrent").disabled = false;
    if ($("btnImportOnePerItem")) $("btnImportOnePerItem").disabled = false;
  }

  function closeBatchPhotosModal() {
    $("modalBatchPhotos").classList.remove("open");
    cleanupBatchUploadEntries();
  }

  function refreshBatchPhotosModalUI() {
    const entries = state.batchUploadEntries || [];
    const checkedCount = entries.filter((e) => e.checked).length;
    $("batchPhotoCountBadge").textContent = `${checkedCount}/${entries.length}`;

    const toggleBtn = $("btnBatchToggleAllPreview");
    if (toggleBtn) {
      toggleBtn.textContent = checkedCount === entries.length ? "☐ Bỏ chọn hết" : "☑️ Chọn tất cả";
    }

    const ship = state.currentShipment;
    const activeItem = getActiveItem();
    const isExplicitOverview = state.selectedId === OVERVIEW_ID && ((ship && ship.items && ship.items.length > 0) || state.explicitOverviewClick);
    const curTargetLabel = isExplicitOverview
      ? "0000_TONG_QUAN_KIEN"
      : (activeItem ? `folder #${activeItem.folderId}` : "Vật tư #0001");

    const btnAll = $("btnImportAllToCurrent");
    const btnSpread = $("btnImportOnePerItem");
    btnAll.disabled = checkedCount === 0;
    btnSpread.disabled = checkedCount === 0;
    btnAll.textContent = `📂 Lưu chung ${checkedCount} ảnh vào ${curTargetLabel}`;
    btnSpread.textContent = `⚡ Rải ${checkedCount} ảnh = ${checkedCount} Vật tư liên tiếp`;

    $("batchPhotoPreviewGrid").innerHTML = entries.map((ent, idx) => `
      <div class="batch-prev-card ${ent.checked ? "" : "unchecked"}" data-batch-idx="${idx}" title="Chạm để chọn / bỏ chọn ảnh này">
        <span class="batch-prev-badge">${ent.checked ? "✓ #" + (idx + 1) : "Bỏ qua"}</span>
        <img src="${ent.thumbUrl}" alt="${escapeHtml(ent.file.name || "Ảnh")}" />
        <div class="batch-prev-name">${escapeHtml(ent.file.name || ("anh_" + (idx + 1)))}</div>
      </div>
    `).join("");
  }

  function appendFilesToBatchModal(files) {
    const sorted = files.slice().sort((a, b) =>
      String(a.name || "").localeCompare(String(b.name || ""), undefined, { numeric: true, sensitivity: "base" })
    );
    sorted.forEach((file) => {
      state.batchUploadEntries.push({
        file,
        thumbUrl: URL.createObjectURL(file),
        checked: true
      });
    });
    refreshBatchPhotosModalUI();
  }

  function openBatchPhotosModal(files) {
    cleanupBatchUploadEntries();
    if ($("chkBatchTimemark")) {
      $("chkBatchTimemark").checked = !$("chkWatermark") || $("chkWatermark").checked;
    }
    appendFilesToBatchModal(files);
    $("modalBatchPhotos").classList.add("open");
  }

  async function executeBatchPhotoImport(mode) {
    if (!checkNotLocked()) return;
    const ship = state.currentShipment;
    if (!ship) return;

    const chosen = (state.batchUploadEntries || []).filter((e) => e.checked);
    if (!chosen.length) {
      showToast("Chưa có ảnh nào được tích chọn để lưu.", "error");
      return;
    }

    const useTimemark = Boolean($("chkBatchTimemark") && $("chkBatchTimemark").checked);
    const useOrigTime = Boolean($("chkBatchOrigTime") && $("chkBatchOrigTime").checked);

    $("btnImportAllToCurrent").disabled = true;
    $("btnImportOnePerItem").disabled = true;
    const progWrap = $("batchImportProgressWrap");
    const progText = $("batchImportProgressText");
    const progPct = $("batchImportProgressPct");
    const progBar = $("batchImportProgressBar");
    progWrap.style.display = "block";

    ship.items = ship.items || [];
    const touchedItems = new Set();
    let touchedOverview = false;

    // Determine starting item index for "one_per_item"
    let spreadStartIdx = 0;
    if (mode === "one_per_item") {
      const curItem = getActiveItem();
      if (curItem) {
        const foundIdx = ship.items.findIndex((i) => i.id === curItem.id);
        spreadStartIdx = foundIdx >= 0 ? foundIdx : 0;
      } else {
        // Prefer first unphotographed item if items exist, otherwise 0
        const firstEmpty = ship.items.findIndex((i) => !i.photos || i.photos.length === 0);
        spreadStartIdx = firstEmpty >= 0 ? firstEmpty : ship.items.length;
      }
    } else {
      // mode === "all_to_current": if crate is empty (0 items) and user didn't explicitly click 0000_TONG_QUAN_KIEN, create #0001
      if (state.selectedId === OVERVIEW_ID && ship.items.length === 0 && !state.explicitOverviewClick) {
        const fid = getNextAvailableFolderId(ship.items);
        const pref = ship.prefix || "VT";
        const firstItem = {
          id: `item_${Date.now()}_${fid}_${Math.random().toString(36).slice(2, 6)}`,
          folderId: fid,
          code: `${pref}-${fid}`,
          name: `Vật tư ${fid}`,
          spec: "",
          qty: 1,
          actualQty: 1,
          unit: "cái",
          status: "pending",
          note: "",
          driveSynced: false,
          photos: []
        };
        ship.items.push(firstItem);
        state.selectedId = firstItem.id;
        state.expandedIds.add(firstItem.id);
      }
    }

    let importedCount = 0;
    let lastTargetItemId = state.selectedId;

    for (let k = 0; k < chosen.length; k++) {
      const file = chosen[k].file;
      const pct = Math.round(((k + 1) / chosen.length) * 100);
      progText.textContent = `⏳ Đang xử lý & đóng dấu ảnh ${k + 1} / ${chosen.length} (${file.name || ""})...`;
      progPct.textContent = `${pct}%`;
      progBar.style.width = `${pct}%`;

      if (k % 2 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }

      try {
        const img = await loadFileAsImage(file);
        const shotDate = (useOrigTime && file.lastModified) ? new Date(file.lastModified) : new Date();
        const ts = formatTimestamp(shotDate);

        if (mode === "all_to_current" && state.selectedId === OVERVIEW_ID) {
          ship.overviewPhotos = ship.overviewPhotos || [];
          const nextNum = ship.overviewPhotos.length + 1;
          const dataUrl = stampWatermarkAndCompress(img, img.naturalWidth, img.naturalHeight, shotDate, {
            item: null,
            isOverview: true,
            nextPhotoNum: nextNum,
            enableWatermark: useTimemark
          });
          ship.overviewPhotos.push({
            dataUrl,
            capturedAt: ts,
            capturedBy: state.operatorName || ship.staff || ""
          });
          ship.overviewDriveSynced = false;
          state.expandedIds.add(OVERVIEW_ID);
          touchedOverview = true;
          importedCount++;
        } else {
          let targetItem = null;
          if (mode === "one_per_item") {
            const targetIdx = spreadStartIdx + k;
            while (ship.items.length <= targetIdx) {
              const fid = getNextAvailableFolderId(ship.items);
              const pref = ship.prefix || "VT";
              ship.items.push({
                id: `item_${Date.now()}_${fid}_${Math.random().toString(36).slice(2, 6)}`,
                folderId: fid,
                code: `${pref}-${fid}`,
                name: `Vật tư ${fid}`,
                spec: "",
                qty: 1,
                actualQty: 1,
                unit: "cái",
                status: "pending",
                note: "",
                driveSynced: false,
                photos: []
              });
            }
            targetItem = ship.items[targetIdx];
          } else {
            targetItem = getActiveItem() || ship.items[0];
          }

          if (targetItem) {
            targetItem.photos = targetItem.photos || [];
            const nextNum = targetItem.photos.length + 1;
            const dataUrl = stampWatermarkAndCompress(img, img.naturalWidth, img.naturalHeight, shotDate, {
              item: targetItem,
              isOverview: false,
              nextPhotoNum: nextNum,
              enableWatermark: useTimemark
            });
            targetItem.photos.push({
              dataUrl,
              capturedAt: ts,
              capturedBy: state.operatorName || ship.staff || ""
            });
            targetItem.driveSynced = false;
            if (targetItem.status === "pending") {
              const req = Number(targetItem.qty) || 0;
              const act = targetItem.actualQty !== undefined && targetItem.actualQty !== "" ? Number(targetItem.actualQty) : req;
              targetItem.status = act < req ? "issue" : "ok";
            }
            state.expandedIds.add(targetItem.id);
            touchedItems.add(targetItem);
            lastTargetItemId = targetItem.id;
            importedCount++;
          }
        }
      } catch (err) {
        console.warn("Bỏ qua file ảnh lỗi:", file && file.name, err);
      }
    }

    if (mode === "one_per_item" && lastTargetItemId) {
      state.selectedId = lastTargetItemId;
    }

    await persistCurrentShipment(true);
    playBeep(1060, 120);
    closeBatchPhotosModal();
    renderAll();

    if (state.dirHandle) {
      try {
        if (touchedOverview) await window.ReportExporter.syncOverviewToDisk(state.dirHandle, ship);
        for (const it of touchedItems) {
          await window.ReportExporter.syncSingleItemToDisk(state.dirHandle, ship, it);
        }
      } catch (_) {}
    }

    if (window.GDriveSync && window.GDriveSync.isConfigured()) {
      if (touchedOverview) window.GDriveSync.enqueueAutoUpload(ship, null);
      for (const it of touchedItems) {
        window.GDriveSync.enqueueAutoUpload(ship, it);
      }
    }

    showToast(
      mode === "one_per_item"
        ? `🎉 Đã nạp & rải đều ${importedCount} ảnh vào ${touchedItems.size} folder vật tư liên tiếp!`
        : `🎉 Đã nạp cùng lúc ${importedCount} ảnh vào thư mục thành công!`,
      "success"
    );
  }

  async function handleUploadedFiles(fileList) {
    const validFiles = extractValidImageFiles(fileList);
    if (!validFiles.length) return;

    if (!state.currentShipment) {
      state.pendingUploadFiles = validFiles;
      showToast(`🖼️ Đã giữ ${validFiles.length} ảnh bạn chọn! Hãy nhập tên Công trình / Xe và bấm Lưu để nạp ngay.`, "info");
      $("btnNewShipment").click();
      return;
    }
    if (!checkNotLocked()) return;

    // Single photo -> fast instant save (0 extra clicks)
    if (validFiles.length === 1) {
      const file = validFiles[0];
      const img = await loadFileAsImage(file);
      const nowObj = new Date();
      const ts = formatTimestamp(nowObj);
      const dataUrl = stampWatermarkAndCompress(img, img.naturalWidth, img.naturalHeight, nowObj);
      await saveCapturedDataUrl(dataUrl, ts);
      return;
    }

    // Multiple photos (2+) -> open smart multi-photo preview & batch assignment modal!
    openBatchPhotosModal(validFiles);
  }

  function loadFileAsImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = reject;
      img.src = url;
    });
  }

  function selectAdjacentItem(delta) {
    const ship = state.currentShipment;
    if (!ship || !ship.items || !ship.items.length) return;
    const list = getFilteredItems();
    const pool = list.length ? list : ship.items;
    const curIdx = pool.findIndex((it) => it.id === state.selectedId);
    let nextIdx = 0;
    if (curIdx >= 0) {
      nextIdx = Math.max(0, Math.min(pool.length - 1, curIdx + delta));
    }
    state.selectedId = pool[nextIdx].id;
    renderAll();
    speakItemAloud(pool[nextIdx]);

    const activeEl = document.querySelector(`.tree-node[data-node-id="${state.selectedId}"]`);
    if (activeEl) activeEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function jumpToNextUnphotographed() {
    const ship = state.currentShipment;
    if (!ship || !ship.items || !ship.items.length) return;
    const items = ship.items;
    const curIdx = items.findIndex((i) => i.id === state.selectedId);

    for (let offset = 1; offset <= items.length; offset++) {
      const candidate = items[(curIdx + offset + items.length) % items.length];
      if (!candidate.photos || candidate.photos.length === 0) {
        state.selectedId = candidate.id;
        state.expandedIds.add(candidate.id);
        renderAll();
        speakItemAloud(candidate);
        const activeEl = document.querySelector(`.tree-node[data-node-id="${state.selectedId}"]`);
        if (activeEl) activeEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
        showToast(`⏭️ Tới mục chưa chụp: #${candidate.folderId} (${candidate.name})`, "info");
        return;
      }
    }

    playBeep(1120, 130);
    showToast("🎉 Tuyệt vời! 100% vật tư trong kiện này đều đã có ảnh chụp!", "success");
  }

  // ======================= REAL WAREHOUSE OPERATIONS: SPLIT, MOVE, CLONE, EXCEL TABLE =======================

  /**
   * Box is full mid-packing -> Split all unphotographed items into a brand new Crate!
   */
  async function splitUnphotographedToNewCrate() {
    if (!checkNotLocked()) return;
    const ship = state.currentShipment;
    if (!ship || !ship.items || !ship.items.length) return;

    const unphotographed = ship.items.filter((i) => !i.photos || i.photos.length === 0);
    const photographed = ship.items.filter((i) => i.photos && i.photos.length > 0);

    if (unphotographed.length === 0) {
      showToast("Tất cả vật tư trong kiện này đều đã chụp ảnh, không còn món dư để tách!", "info");
      return;
    }
    if (photographed.length === 0) {
      showToast("Chưa có vật tư nào được chụp trong kiện này để tách.", "error");
      return;
    }

    const suggestedCode = getNextAvailableCrateCode("KIEN-");
    const newCode = prompt(
      `✂️ THÙNG ĐÃ ĐẦY — TÁCH KIỆN:\nGiữ lại ${photographed.length} vật tư đã chụp trong kiện "${ship.code}", và chuyển ${unphotographed.length} vật tư chưa chụp sang Kiện mới.\n\nNhập Mã Kiện Mới:`,
      suggestedCode
    );
    if (!newCode || !newCode.trim()) return;

    // Keep photographed items in current crate & renumber cleanly
    ship.items = photographed;
    await persistCurrentShipment(true);

    // Move unphotographed items to new crate & renumber 0001..NNNN
    const movedItems = unphotographed.map((it, idx) => {
      const fid = String(idx + 1).padStart(4, "0");
      return Object.assign({}, it, {
        folderId: fid,
        driveSynced: false
      });
    });

    const newCrate = createDefaultShipment(newCode.trim(), 0, ship.prefix || "VT", {
      batchGroup: ship.batchGroup || "",
      customer: ship.customer || "",
      date: ship.date || new Date().toISOString().slice(0, 10),
      staff: state.operatorName || ship.staff || "",
      folderNaming: ship.folderNaming || "id_only"
    });
    newCrate.labelDesign = Object.assign({}, ship.labelDesign || {});
    newCrate.items = movedItems;

    const sum = await window.StorageDB.saveShipment(newCrate);
    upsertSummaryInList(sum);
    await loadAndSwitchShipment(newCrate.id);
    playBeep(1120, 140);
    showToast(`✂️ Đã tách ${movedItems.length} vật tư sang kiện mới "${newCrate.code}"!`, "success");
  }

  /**
   * Move single active item (with photos) to another crate
   */
  function openMoveItemModal() {
    if (!checkNotLocked()) return;
    const item = getActiveItem();
    if (!item || !state.currentShipment) return;

    const otherCrates = state.summaries.filter((s) => s.id !== state.currentShipment.id && !s.isLocked);
    if (!otherCrates.length) {
      showToast("Chưa có kiện hàng mở nào khác để chuyển tới (Hãy tạo thêm kiện mới trước).", "info");
      return;
    }

    $("moveItemDesc").innerHTML = `Chuyển vật tư <strong>#${escapeHtml(item.folderId)} — ${escapeHtml(item.name)}</strong> (kèm ${(item.photos || []).length} ảnh) từ kiện <strong>${escapeHtml(state.currentShipment.code)}</strong> sang:`;
    $("selMoveTargetCrate").innerHTML = otherCrates.map((c) =>
      `<option value="${c.id}">${escapeHtml(c.code)} (${c.itemCount} VT)${c.batchGroup ? " [" + escapeHtml(c.batchGroup) + "]" : ""}</option>`
    ).join("");
    $("modalMoveItem").classList.add("open");
  }

  async function confirmMoveItemToCrate() {
    if (!checkNotLocked()) return;
    const item = getActiveItem();
    const targetId = $("selMoveTargetCrate").value;
    if (!item || !targetId || !state.currentShipment) return;

    const targetCrate = await window.StorageDB.getShipmentById(targetId);
    if (!targetCrate) return;

    // Remove from current crate
    const curItems = state.currentShipment.items;
    const idx = curItems.findIndex((i) => i.id === item.id);
    if (idx < 0) return;
    curItems.splice(idx, 1);
    const nextSel = curItems[Math.min(idx, curItems.length - 1)];
    state.selectedId = nextSel ? nextSel.id : OVERVIEW_ID;
    await persistCurrentShipment(true);

    // Assign conflict-free folderId in target crate
    targetCrate.items = targetCrate.items || [];
    item.folderId = getNextAvailableFolderId(targetCrate.items);
    item.driveSynced = false;
    targetCrate.items.push(item);
    const targetSum = await window.StorageDB.saveShipment(targetCrate);
    upsertSummaryInList(targetSum);

    $("modalMoveItem").classList.remove("open");
    renderAll();
    showToast(`📦➡️ Đã chuyển vật tư sang kiện "${targetCrate.code}" (Folder mới #${item.folderId})!`, "success");
  }

  /**
   * Clone a crate's item list structure (without old photos) to pack identical standard crates!
   */
  async function cloneCrateTemplate(sourceId) {
    const src = (state.currentShipment && state.currentShipment.id === sourceId)
      ? state.currentShipment
      : await window.StorageDB.getShipmentById(sourceId);
    if (!src) return;

    const suggested = getNextAvailableCrateCode("KIEN-");
    const newCode = prompt(
      `📑 NHÂN BẢN MẪU KIỆN "${src.code}" (${(src.items || []).length} danh mục vật tư, làm sạch ảnh cũ để chụp mới).\n\nNhập Mã Kiện Mới:`,
      suggested
    );
    if (!newCode || !newCode.trim()) return;

    const cloned = createDefaultShipment(newCode.trim(), 0, src.prefix || "VT", {
      batchGroup: src.batchGroup || "",
      customer: src.customer || "",
      date: new Date().toISOString().slice(0, 10),
      staff: state.operatorName || src.staff || "",
      folderNaming: src.folderNaming || "id_only"
    });
    cloned.labelDesign = Object.assign({}, src.labelDesign || {});
    cloned.items = (src.items || []).map((it, idx) => ({
      id: `item_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      folderId: it.folderId,
      code: it.code,
      name: it.name,
      spec: it.spec || "",
      qty: it.qty,
      actualQty: it.qty,
      unit: it.unit || "cái",
      status: "pending",
      note: it.note || "",
      driveSynced: false,
      photos: []
    }));

    const sum = await window.StorageDB.saveShipment(cloned);
    upsertSummaryInList(sum);
    await loadAndSwitchShipment(cloned.id);
    renderCrateManagerModal();
    showToast(`📑 Đã nhân bản kiện "${cloned.code}" với ${cloned.items.length} danh mục vật tư chuẩn!`, "success");
  }

  /**
   * Excel-like Quick Table Editor for fast bulk typing
   */
  function openQuickTableModal() {
    const ship = state.currentShipment;
    if (!ship) return;
    $("quickTableCrateLabel").textContent = `${ship.code} — ${(ship.items || []).length} vật tư`;
    renderQuickTableRows();
    $("modalQuickTable").classList.add("open");
  }

  function renderQuickTableRows() {
    const ship = state.currentShipment;
    if (!ship) return;
    const locked = Boolean(ship.isLocked);
    const items = ship.items || [];
    const tbody = $("quickTableBody");

    if (!items.length) {
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:20px;color:var(--text-light)">Chưa có vật tư. Nhấn "+ Thêm dòng cuối" để bắt đầu gõ.</td></tr>`;
      return;
    }

    tbody.innerHTML = items.map((it, rIdx) => {
      const pCnt = (it.photos || []).length;
      const act = it.actualQty !== undefined ? it.actualQty : it.qty;
      return `
        <tr data-qt-id="${it.id}">
          <td><input class="qt-input" style="font-family:Consolas,monospace;font-weight:700" data-qt-prop="folderId" data-qt-row="${rIdx}" value="${escapeHtml(it.folderId)}" ${locked ? "disabled" : ""} /></td>
          <td><input class="qt-input" style="font-family:Consolas,monospace;font-weight:700" data-qt-prop="code" data-qt-row="${rIdx}" value="${escapeHtml(it.code)}" ${locked ? "disabled" : ""} /></td>
          <td><input class="qt-input" data-qt-prop="name" data-qt-row="${rIdx}" value="${escapeHtml(it.name)}" ${locked ? "disabled" : ""} /></td>
          <td><input class="qt-input" data-qt-prop="spec" data-qt-row="${rIdx}" value="${escapeHtml(it.spec || "")}" ${locked ? "disabled" : ""} /></td>
          <td><input type="number" step="any" class="qt-input" data-qt-prop="qty" data-qt-row="${rIdx}" value="${escapeHtml(it.qty)}" ${locked ? "disabled" : ""} /></td>
          <td><input type="number" step="any" class="qt-input" data-qt-prop="actualQty" data-qt-row="${rIdx}" value="${escapeHtml(act)}" ${locked ? "disabled" : ""} /></td>
          <td><input class="qt-input" data-qt-prop="unit" data-qt-row="${rIdx}" value="${escapeHtml(it.unit || "cái")}" ${locked ? "disabled" : ""} /></td>
          <td><input class="qt-input" data-qt-prop="note" data-qt-row="${rIdx}" value="${escapeHtml(it.note || "")}" ${locked ? "disabled" : ""} /></td>
          <td style="text-align:center">
            <button class="btn ${pCnt > 0 ? "btn-outline" : "btn-primary"} btn-sm" data-qt-jump="${it.id}" title="Nhảy ra màn hình Camera chụp món này">
              📷 ${pCnt}
            </button>
          </td>
        </tr>
      `;
    }).join("");
  }

  // ======================= LOCK, CRATE MANAGER & SYNC =======================

  async function toggleLockCurrentCrate() {
    const ship = state.currentShipment;
    if (!ship) return;

    if (ship.isLocked) {
      ship.isLocked = false;
      await persistCurrentShipment(true);
      renderAll();
      showToast(`🔓 Đã mở khóa kiện "${ship.code}" để chỉnh sửa.`, "info");
      return;
    }

    const items = ship.items || [];
    if (items.length === 0) {
      showToast("Kiện hàng đang trống (0 vật tư), chưa thể chốt niêm phong!", "error");
      return;
    }

    const missingPhotos = items.filter((i) => !i.photos || i.photos.length === 0);
    const issues = items.filter((i) => i.status === "issue");

    if (missingPhotos.length > 0) {
      const sampleIds = missingPhotos.slice(0, 5).map((i) => `#${i.folderId}`).join(", ");
      const jump = confirm(
        `⚠️ CẢNH BÁO SÓT ẢNH:\nKiện "${ship.code}" còn ${missingPhotos.length} vật tư CHƯA CHỤP ẢNH (${sampleIds}${missingPhotos.length > 5 ? "..." : ""}).\n\nNhấn OK để nhảy ngay tới vật tư chưa chụp đầu tiên.\nNhấn Cancel nếu bạn muốn tách món dư sang kiện mới hoặc ép khóa.`
      );
      if (jump) {
        state.selectedId = missingPhotos[0].id;
        state.expandedIds.add(missingPhotos[0].id);
        renderAll();
        return;
      }
      if (!confirm(`Xác nhận: Bạn chắc chắn vẫn muốn KHÓA kiện dù còn ${missingPhotos.length} mục chưa có ảnh?`)) {
        return;
      }
    } else if (issues.length > 0) {
      if (!confirm(`⚠️ Kiện có ${issues.length} vật tư đang gắn cờ THIẾU/LỖI. Vẫn xác nhận CHỐT & KHÓA kiện "${ship.code}"?`)) {
        return;
      }
    }

    ship.isLocked = true;
    ship.lockedBy = state.operatorName || ship.staff || "";
    ship.lockedAt = formatTimestamp();
    await persistCurrentShipment(true);
    playBeep(1150, 150);
    renderAll();

    // Auto-push locked crate to Google Drive & Google Sheet (or warn if Bridge URL isn't connected yet!)
    if (window.GDriveSync && window.GDriveSync.isConfigured()) {
      showToast(`🔒 Đã khóa kiện "${ship.code}" — Đang tự động đẩy Ảnh lên Drive & Dữ liệu vào Google Sheet...`, "info");
      try {
        await window.GDriveSync.syncFullShipmentToDrive(
          ship,
          (step, total, label) => {
            refreshDrivePillUI({ state: "uploading", text: `Chốt ${step}/${total} (${label})` });
          },
          "",
          false
        );
        upsertSummaryInList(window.StorageDB.extractSummary(ship));
        refreshDrivePillUI({ state: "connected", text: "Đã chốt & lưu Drive+Sheet ✓" });
        renderAll();
        showToast(`🎉 Đã chốt & lưu toàn bộ Ảnh + Mã vạch Xe + Google Sheet cho "${ship.vehicle || ship.code}"!`, "success");
      } catch (err) {
        refreshDrivePillUI({ state: "error", text: "Chờ đồng bộ lại" });
        showToast(`⚠️ Đã khóa kiện nhưng lỗi mạng khi đẩy Drive/Sheet: ${err.message}`, "error");
      }
    } else {
      showToast(`⚠️ Đã khóa trên máy này, NHƯNG chưa lên Google Drive & Sheet vì chưa gắn Cầu Nối!`, "error");
      if ($("btnDriveSettings")) $("btnDriveSettings").click();
    }
  }

  let isBidirectionalSyncRunning = false;
  async function syncBidirectionalWithDrive(opts = {}) {
    const { pushUnsynced = true, pullRemote = true, quiet = false } = opts;
    if (!window.GDriveSync || !window.GDriveSync.isConfigured() || isBidirectionalSyncRunning) {
      return { pushed: 0, pulled: 0 };
    }
    isBidirectionalSyncRunning = true;
    let pushedCount = 0;
    let pulledCount = 0;

    try {
      // 1. Push any local unsynced crates (e.g. crates photographed offline or before connecting Bridge!)
      if (pushUnsynced && state.summaries.length > 0) {
        const unsynced = state.summaries.filter((s) => !s.driveShipmentFolderUrl || (s.dirtyCount && s.dirtyCount > 0));
        if (unsynced.length > 0) {
          showToast(`☁️ Đang tự động đẩy ${unsynced.length} chuyến xe trên thiết bị này lên Google Drive & Sheet...`, "info");
          await window.GDriveSync.syncMultipleShipmentsToDrive(
            unsynced,
            (cIdx, cTotal, crateCode, step, total) => {
              refreshDrivePillUI({ state: "uploading", text: `Đẩy ${cIdx}/${cTotal} (${crateCode}: ${step}/${total})` });
            }
          );
          pushedCount = unsynced.length;
          state.summaries = await window.StorageDB.getAllShipmentSummaries();
          if (state.currentShipment) {
            state.currentShipment = await window.StorageDB.getShipmentById(state.currentShipment.id);
          }
        }
      }

      // 2. Pull any remote crates from Google Drive onto this device (so PC sees what Phone shot!)
      if (pullRemote) {
        if (!quiet && pushedCount === 0) {
          refreshDrivePillUI({ state: "uploading", text: "Đang kiểm tra Drive..." });
        }
        const remoteCrates = await window.GDriveSync.listRemoteCrates();
        for (let i = 0; i < remoteCrates.length; i++) {
          const rc = remoteCrates[i];
          if (!rc || !rc.jsonFileId) continue;
          const localByFolder = state.summaries.find((s) => s.driveShipmentFolderId && s.driveShipmentFolderId === rc.folderId);
          const localByName = !localByFolder
            ? state.summaries.find((s) =>
                window.ReportExporter.getShipmentRootName(s) === rc.folderName &&
                window.ReportExporter.getBatchFolderName(s) === (rc.batchGroup || "")
              )
            : null;
          const matchedLocal = localByFolder || localByName;
          const remoteTs = rc.updatedAt ? Date.parse(rc.updatedAt) : 0;
          const shouldPull = !matchedLocal || (
            (!matchedLocal.dirtyCount || matchedLocal.dirtyCount === 0) &&
            remoteTs > (matchedLocal.updatedAt || 0) + 5000
          );

          if (shouldPull) {
            refreshDrivePillUI({ state: "uploading", text: `Tải ${rc.folderName}...` });
            const pulledShip = await window.GDriveSync.pullRemoteCrate(rc.jsonFileId);
            const remotePhotoTotal = ((pulledShip.overviewPhotos && pulledShip.overviewPhotos.length) || 0) +
              (pulledShip.items || []).reduce((acc, it) => acc + ((it.photos && it.photos.length) || 0), 0);

            // Safety guard: NEVER overwrite a local crate if local has more photos or items than remote JSON!
            if (matchedLocal && (
              (matchedLocal.totalPhotoFiles || 0) > remotePhotoTotal ||
              (matchedLocal.itemCount || 0) > ((pulledShip.items && pulledShip.items.length) || 0)
            )) {
              continue;
            }

            if (!pulledShip.driveShipmentFolderId && rc.folderId) pulledShip.driveShipmentFolderId = rc.folderId;
            if (!pulledShip.driveShipmentFolderUrl && rc.folderUrl) pulledShip.driveShipmentFolderUrl = rc.folderUrl;
            const sum = await window.StorageDB.saveShipment(pulledShip);
            upsertSummaryInList(sum);
            pulledCount++;
          }
        }
      }

      if (pushedCount > 0 || pulledCount > 0) {
        state.summaries = await window.StorageDB.getAllShipmentSummaries();
        if (!state.currentShipment && state.summaries.length > 0) {
          await loadAndSwitchShipment(state.summaries[0].id);
        } else if (state.currentShipment) {
          state.currentShipment = await window.StorageDB.getShipmentById(state.currentShipment.id);
          renderAll();
        }
        refreshDrivePillUI({ state: "connected", text: "Đã đồng bộ ✓" });
        if (!quiet || pulledCount > 0 || pushedCount > 0) {
          const parts = [];
          if (pushedCount > 0) parts.push(`đẩy ${pushedCount} xe lên Drive+Sheet`);
          if (pulledCount > 0) parts.push(`kéo ${pulledCount} xe từ Drive về máy`);
          showToast(`☁️✓ Đồng bộ hoàn tất: Đã ${parts.join(" & ")}!`, "success");
        }
      } else {
        refreshDrivePillUI();
        if (!quiet) {
          showToast("☁️ Dữ liệu trên máy đã khớp với Google Drive (Chưa có xe mới trên Drive).", "info");
        }
      }
    } catch (err) {
      refreshDrivePillUI();
      if (!quiet) showToast("Lỗi đồng bộ Google Drive: " + err.message, "error");
    } finally {
      isBidirectionalSyncRunning = false;
    }
    return { pushed: pushedCount, pulled: pulledCount };
  }

  async function switchAdjacentCrate(delta) {
    if (!state.summaries.length || !state.currentShipment) return;
    const idx = state.summaries.findIndex((s) => s.id === state.currentShipment.id);
    if (idx < 0) return;
    const nextIdx = Math.max(0, Math.min(state.summaries.length - 1, idx + delta));
    if (nextIdx === idx) {
      showToast(delta > 0 ? "Đang ở kiện cuối cùng." : "Đang ở kiện đầu tiên.", "info");
      return;
    }
    const target = state.summaries[nextIdx];
    await loadAndSwitchShipment(target.id);
    showToast(`📦 Đã chuyển sang kiện: ${target.code} (${target.itemCount} VT)`, "info");
  }

  function getCratesFilteredInManager() {
    const batchVal = $("crateBatchFilter") ? $("crateBatchFilter").value : "__ALL__";
    const q = ($("crateSearchInput") ? $("crateSearchInput").value : "").trim().toLowerCase();
    return state.summaries.filter((s) => {
      if (batchVal !== "__ALL__") {
        const b = (s.batchGroup || "").trim();
        if (batchVal === "__NONE__" && b !== "") return false;
        if (batchVal !== "__NONE__" && b !== batchVal) return false;
      }
      if (q) {
        const crateHay = `${s.code} ${s.batchGroup || ""} ${s.customer || ""} ${s.date || ""} ${s.staff || ""}`.toLowerCase();
        if (crateHay.includes(q)) {
          s._matchedItemCount = 0;
          return true;
        }
        // Deep search inside crate's lightweight itemIndex!
        const itemMatches = (s.itemIndex || []).filter((it) => it._q.includes(q)).length;
        if (itemMatches > 0) {
          s._matchedItemCount = itemMatches;
          return true;
        }
        return false;
      }
      s._matchedItemCount = 0;
      return true;
    });
  }

  function renderCrateManagerModal() {
    const batchSel = $("crateBatchFilter");
    const prevVal = batchSel.value || "__ALL__";
    const batches = Array.from(new Set(state.summaries.map((s) => (s.batchGroup || "").trim()).filter(Boolean)));
    let optHtml = `<option value="__ALL__">Tất cả Đợt / Lô xuất (${state.summaries.length} kiện)</option>`;
    batches.forEach((b) => {
      const cnt = state.summaries.filter((s) => (s.batchGroup || "").trim() === b).length;
      optHtml += `<option value="${escapeHtml(b)}">📁 Đợt: ${escapeHtml(b)} (${cnt} kiện)</option>`;
    });
    if (state.summaries.some((s) => !(s.batchGroup || "").trim())) {
      optHtml += `<option value="__NONE__">(Kiện lẻ chưa gán Đợt)</option>`;
    }
    batchSel.innerHTML = optHtml;
    if (Array.from(batchSel.options).some((o) => o.value === prevVal)) {
      batchSel.value = prevVal;
    }

    const list = getCratesFilteredInManager();
    const totalCrates = list.length;
    const totalItems = list.reduce((sum, s) => sum + (s.itemCount || 0), 0);
    const doneCrates = list.filter((s) => s.isLocked || (s.itemCount > 0 && s.photographedCount === s.itemCount)).length;
    const syncedCrates = list.filter((s) => Boolean(s.driveShipmentFolderUrl)).length;

    $("crateSummaryBar").innerHTML = `
      <div class="crate-stat-box"><span>Số kiện hiển thị</span><strong>${totalCrates} kiện</strong></div>
      <div class="crate-stat-box"><span>Tổng danh mục vật tư</span><strong style="color:var(--primary)">${totalItems} vật tư</strong></div>
      <div class="crate-stat-box"><span>Hoàn tất / Đã khóa</span><strong style="color:var(--success)">${doneCrates} / ${totalCrates}</strong></div>
      <div class="crate-stat-box"><span>Đã có trên Google Drive</span><strong style="color:#059669">${syncedCrates} / ${totalCrates}</strong></div>
    `;

    const tbody = $("crateTableBody");
    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:20px;color:var(--text-light)">Không có kiện hàng nào khớp tìm kiếm.</td></tr>`;
      return;
    }

    tbody.innerHTML = list.map((s) => {
      const pct = s.itemCount > 0 ? Math.round((s.photographedCount / s.itemCount) * 100) : 0;
      const isCur = state.currentShipment && state.currentShipment.id === s.id;
      const driveBadge = s.driveShipmentFolderUrl
        ? `<a href="${escapeHtml(s.driveShipmentFolderUrl)}" target="_blank" rel="noopener" style="color:#15803d;font-weight:700;text-decoration:none">☁️ Mở ↗</a>${s.dirtyCount > 0 ? `<div style="font-size:10px;color:#d97706">${s.dirtyCount} mục mới</div>` : ""}`
        : `<span style="color:#94a3b8;font-size:11.5px">Chưa đẩy</span>`;

      const gInfo = window.ReportExporter.getProjectOrNoteDisplay(s);
      return `
        <tr class="${isCur ? "current-row" : ""}">
          <td style="font-family:Consolas,monospace;font-size:12px;color:#0369a1">${escapeHtml(s.date || "—")}</td>
          <td style="font-family:Consolas,monospace;font-weight:800">
            ${s.isLocked ? "🔒 " : ""}🚚 ${escapeHtml((s.vehicle ? s.vehicle + " • " : "") + s.code)}
            ${isCur ? `<span style="background:#0284c7;color:#fff;font-size:10px;padding:1px 6px;border-radius:99px;margin-left:4px">Đang mở</span>` : ""}
            ${s._matchedItemCount > 0 ? `<div style="font-size:10.5px;color:#0284c7;font-family:'Segoe UI',sans-serif">🎯 Chứa ${s._matchedItemCount} VT khớp</div>` : ""}
          </td>
          <td>${gInfo.prefixIcon} <strong>${escapeHtml(gInfo.hasProject ? gInfo.label : "Ghi chú: " + gInfo.label)}</strong>${s.project && s.shipmentNote ? `<div style="font-size:11px;color:#b45309">📝 ${escapeHtml(s.shipmentNote)}</div>` : ""}${s.staff ? `<div style="font-size:11px;color:#64748b">NV: ${escapeHtml(s.staff)}</div>` : ""}</td>
          <td style="text-align:center;font-weight:700">${s.itemCount} VT</td>
          <td>
            <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:3px">
              <span>📷 ${s.photographedCount}/${s.itemCount}</span>
              <strong>${pct}%</strong>
            </div>
            <div class="progress-track" style="height:6px;margin:0">
              <div class="progress-fill" style="width:${pct}%"></div>
            </div>
          </td>
          <td style="text-align:center">${driveBadge}</td>
          <td style="text-align:right;white-space:nowrap">
            <button class="btn btn-primary btn-sm" data-open-crate="${s.id}">Mở</button>
            <button class="btn btn-outline btn-sm" data-clone-crate="${s.id}" title="Nhân bản danh sách vật tư của kiện này sang kiện mới (không lấy ảnh cũ)">📑 Nhân bản</button>
            <button class="btn btn-danger-outline btn-sm" data-del-crate="${s.id}" title="Xóa xe/kiện này">🗑️</button>
          </td>
        </tr>
      `;
    }).join("");
  }

  function quickAddOneItem(silentToast = false) {
    if (!state.currentShipment) {
      $("btnNewShipment").click();
      return null;
    }
    if (!checkNotLocked()) return null;
    const ship = state.currentShipment;
    if (!ship) return null;
    ship.items = ship.items || [];
    const folderId = getNextAvailableFolderId(ship.items);
    const prefix = ship.prefix || "VT";
    const newItem = {
      id: `item_${Date.now()}_${folderId}_${Math.random().toString(36).slice(2, 6)}`,
      folderId,
      code: `${prefix}-${folderId}`,
      name: `Vật tư ${folderId}`,
      spec: "",
      qty: 1,
      actualQty: 1,
      unit: "cái",
      status: "pending",
      note: "",
      driveSynced: false,
      photos: []
    };
    ship.items.push(newItem);
    state.selectedId = newItem.id;
    state.expandedIds.add(newItem.id);
    persistCurrentShipment(true);
    renderAll();
    if (!silentToast) {
      showToast(`➕ Đã thêm folder #${folderId} vào kiện ${ship.code} (Tổng: ${ship.items.length} VT)`, "success");
    }
    return newItem;
  }

  function renumberCurrentShipmentFolders() {
    if (!checkNotLocked()) return;
    const ship = state.currentShipment;
    if (!ship || !ship.items || !ship.items.length) return;
    if (!confirm(`Đánh lại số thứ tự thư mục liền mạch từ 0001 đến ${String(ship.items.length).padStart(4, "0")} cho kiện "${ship.code}"?`)) return;

    ship.items.forEach((it, idx) => {
      const newFid = String(idx + 1).padStart(4, "0");
      if (it.folderId !== newFid) {
        it.folderId = newFid;
        it.driveSynced = false;
      }
    });
    persistCurrentShipment(true);
    renderAll();
    showToast(`🔢 Đã chuẩn hóa STT folder 0001..${String(ship.items.length).padStart(4, "0")}!`, "success");
  }

  // ======================= GLOBAL DATA RETRIEVAL & AUDIT CENTER =======================

  function buildProofClipboardText(rec) {
    const statusText = rec.status === "ok" ? "ĐẠT QC (Đủ SL)" : (rec.status === "issue" ? "CẢNH BÁO (Thiếu/Lỗi)" : "Chờ kiểm");
    const lines = [
      `📦 HỒ SƠ ĐỐI SOÁT VẬT TƯ XUẤT KHO`,
      `• Đợt/Lô xuất : ${rec.batchGroup || "—"}`,
      `• Kiện hàng   : ${rec.shipmentCode} (Folder #${rec.folderId})`,
      rec.customer ? `• Khách/Dự án : ${rec.customer}` : null,
      `• Mã vật tư   : ${rec.code}`,
      `• Tên vật tư  : ${rec.name}`,
      rec.spec ? `• Quy cách/SN : ${rec.spec}` : null,
      `• Số lượng    : ${rec.actualQty} / ${rec.qty} ${rec.unit || "cái"} (${statusText})`,
      `• Ảnh chụp    : ${rec.photoCount} ảnh${rec.capturedAt ? " • Lúc: " + rec.capturedAt : ""}${rec.capturedBy ? " • NV: " + rec.capturedBy : ""}`,
      rec.note ? `• Ghi chú     : ${rec.note}` : null,
      rec.driveUrl ? `• Link Drive  : ${rec.driveUrl}` : null
    ].filter(Boolean);
    return lines.join("\n");
  }

  async function copyTextToClipboard(text, toastMsg = "📋 Đã copy thông tin đối soát để dán gửi Zalo/Email!") {
    try {
      await navigator.clipboard.writeText(text);
      showToast(toastMsg, "success");
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      showToast(toastMsg, "success");
    }
  }

  function openLightboxGallery(photoItems, startIdx = 0) {
    if (!photoItems || !photoItems.length) return;
    state.lbPhotos = photoItems;
    state.lbIndex = Math.max(0, Math.min(photoItems.length - 1, startIdx));
    refreshLightboxFrame();
    $("lightbox").classList.add("open");
  }

  function refreshLightboxFrame() {
    const entry = state.lbPhotos[state.lbIndex];
    if (!entry) return;
    $("lightboxImg").src = entry.src;
    const prefix = state.lbPhotos.length > 1 ? `[${state.lbIndex + 1}/${state.lbPhotos.length}] ` : "";
    $("lightboxCaption").textContent = prefix + (entry.caption || "");
    const dl = $("btnLbDownload");
    dl.href = entry.src;
    dl.download = entry.filename || "anh_bang_chung.jpg";
    $("btnLbPrev").style.display = state.lbPhotos.length > 1 ? "inline-flex" : "none";
    $("btnLbNext").style.display = state.lbPhotos.length > 1 ? "inline-flex" : "none";
  }

  function stepLightbox(delta) {
    if (!state.lbPhotos.length) return;
    state.lbIndex = (state.lbIndex + delta + state.lbPhotos.length) % state.lbPhotos.length;
    refreshLightboxFrame();
  }

  function openGlobalSearchModal(prefillQuery = "") {
    // Populate batch dropdown
    const batchSel = $("gsBatchSelect");
    const prevBatch = batchSel.value || "__ALL__";
    const batches = Array.from(new Set(state.summaries.map((s) => (s.batchGroup || "").trim()).filter(Boolean)));
    let bHtml = `<option value="__ALL__">Tất cả Đợt / Lô (${state.summaries.length} kiện)</option>`;
    batches.forEach((b) => {
      bHtml += `<option value="${escapeHtml(b)}">📁 ${escapeHtml(b)}</option>`;
    });
    batchSel.innerHTML = bHtml;
    if (Array.from(batchSel.options).some((o) => o.value === prevBatch)) {
      batchSel.value = prevBatch;
    }

    if (prefillQuery) {
      $("gsQueryInput").value = prefillQuery;
    }
    $("gsDecodedBanner").style.display = "none";
    $("modalGlobalSearch").classList.add("open");
    runGlobalSearch();
    setTimeout(() => {
      $("gsQueryInput").focus();
      $("gsQueryInput").select();
    }, 60);
  }

  function normalizeSearchTokens(rawQuery) {
    const q = String(rawQuery || "").trim().toLowerCase();
    if (!q) return [];
    // Support scanning/pasting the unified Vehicle QR or Code 128 payload!
    if (q.includes("xe:")) {
      const mVeh = q.match(/xe:\s*([^\n\r(]+)/i);
      if (mVeh && mVeh[1]) return mVeh[1].trim().split(/\s+/).filter(Boolean);
    }
    if (q.startsWith("{") && q.includes('"xe"')) {
      try {
        const obj = JSON.parse(rawQuery);
        if (obj && obj.xe) return String(obj.xe).toLowerCase().trim().split(/\s+/).filter(Boolean);
      } catch (_) {}
    }
    if (q.includes("|")) {
      const parts = q.split("|").map((p) => p.trim()).filter(Boolean);
      // Vehicle Code128 format: Date|Group|Vehicle|30VT|SL:120 or Group|Vehicle|30VT|SL:120
      if (parts.length >= 3 && /^\d+vt$/i.test(parts[parts.length - 2])) {
        const vehPart = parts[parts.length - 3].replace(/-/g, " ").trim();
        return vehPart ? vehPart.split(/\s+/).filter(Boolean) : [];
      }
      const codePart = parts[0];
      return codePart ? codePart.replace(/-/g, " ").split(/\s+/).filter(Boolean) : [];
    }
    if (q.includes("mã vt:")) {
      const m = q.match(/mã vt:\s*([^\n\r]+)/i);
      if (m && m[1]) return [m[1].trim().toLowerCase()];
    }
    return q.split(/\s+/).filter(Boolean);
  }

  function runGlobalSearch() {
    const t0 = performance.now();
    const tokens = normalizeSearchTokens($("gsQueryInput").value);
    const batchVal = $("gsBatchSelect").value;
    const statusVal = $("gsStatusSelect").value;
    const dateFrom = $("gsDateFrom").value;
    const dateTo = $("gsDateTo").value;

    const matched = [];
    const matchedCrateSet = new Set();

    for (let sIdx = 0; sIdx < state.summaries.length; sIdx++) {
      const s = state.summaries[sIdx];
      if (batchVal !== "__ALL__" && (s.batchGroup || "").trim() !== batchVal) continue;
      if (dateFrom && s.date && s.date < dateFrom) continue;
      if (dateTo && s.date && s.date > dateTo) continue;

      const idxList = s.itemIndex || [];
      for (let i = 0; i < idxList.length; i++) {
        const it = idxList[i];
        if (statusVal === "issue" && it.status !== "issue") continue;
        if (statusVal === "ok" && it.status !== "ok") continue;
        if (statusVal === "nophoto" && it.photoCount > 0) continue;
        if (statusVal === "hasphoto" && it.photoCount === 0) continue;

        if (tokens.length > 0) {
          let allMatch = true;
          for (let t = 0; t < tokens.length; t++) {
            if (!it._q.includes(tokens[t])) {
              allMatch = false;
              break;
            }
          }
          if (!allMatch) continue;
        }

        matchedCrateSet.add(s.id);
        matched.push({
          shipmentId: s.id,
          shipmentCode: s.code,
          batchGroup: s.batchGroup || "",
          customer: s.customer || "",
          date: s.date || "",
          driveUrl: s.driveShipmentFolderUrl || "",
          itemId: it.itemId,
          folderId: it.folderId,
          code: it.code,
          name: it.name,
          spec: it.spec,
          qty: it.qty,
          actualQty: it.actualQty,
          unit: it.unit,
          status: it.status,
          note: it.note,
          photoCount: it.photoCount,
          capturedAt: it.capturedAt,
          capturedBy: it.capturedBy
        });
      }
    }

    const elapsedMs = (performance.now() - t0).toFixed(1);
    state.gsCurrentResults = matched;
    $("gsStatsText").innerHTML = `⚡ Tìm thấy <strong>${matched.length}</strong> vật tư xuyên <strong>${matchedCrateSet.size}</strong> kiện hàng trong <strong>${elapsedMs} ms</strong>${matched.length > 300 ? " (Đang hiển thị 300 kết quả đầu, hãy gõ thêm từ khóa để thu hẹp)" : ""}`;

    const tbody = $("gsResultsBody");
    if (!matched.length) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:24px;color:var(--text-light)">Không tìm thấy vật tư nào khớp điều kiện tra cứu.</td></tr>`;
      return;
    }

    const slice = matched.slice(0, 300);
    tbody.innerHTML = slice.map((r, idx) => {
      const qcBadge = r.status === "ok"
        ? `<span style="color:#166534;background:#dcfce7;padding:1px 6px;border-radius:99px;font-size:10.5px;font-weight:700">ĐẠT</span>`
        : (r.status === "issue"
            ? `<span style="color:#991b1b;background:#fee2e2;padding:1px 6px;border-radius:99px;font-size:10.5px;font-weight:700">LỖI/THIẾU</span>`
            : `<span style="color:#475569;background:#e2e8f0;padding:1px 6px;border-radius:99px;font-size:10.5px;font-weight:700">CHỜ</span>`);

      return `
        <tr>
          <td>
            <div style="font-family:Consolas,monospace;font-weight:800">${escapeHtml(r.shipmentCode)}</div>
            <div style="font-size:11px;color:#0369a1">${escapeHtml(r.batchGroup || r.date || "")}</div>
          </td>
          <td style="font-family:Consolas,monospace;font-weight:700">#${escapeHtml(r.folderId)}</td>
          <td>
            <div style="font-weight:700">${escapeHtml(r.name)}</div>
            <div style="font-size:11.5px;color:#334155;font-family:Consolas,monospace">Mã: ${escapeHtml(r.code)}${r.spec ? " • SN/QC: " + escapeHtml(r.spec) : ""}</div>
            ${r.note ? `<div style="font-size:11px;color:#b45309;font-style:italic">Ghi chú: ${escapeHtml(r.note)}</div>` : ""}
          </td>
          <td style="text-align:center;font-weight:700">${escapeHtml(r.actualQty)}/${escapeHtml(r.qty)} ${escapeHtml(r.unit)}</td>
          <td style="text-align:center">
            ${qcBadge}
            <div style="font-size:11px;margin-top:2px;color:${r.photoCount > 0 ? "#0284c7" : "#94a3b8"};font-weight:700">📷 ${r.photoCount} ảnh</div>
          </td>
          <td style="font-size:11px;color:#475569">
            ${r.capturedBy ? `<div>👷 <strong>${escapeHtml(r.capturedBy)}</strong></div>` : ""}
            <div>${escapeHtml(r.capturedAt || r.date || "—")}</div>
          </td>
          <td style="text-align:right;white-space:nowrap">
            <button class="btn btn-primary btn-sm" data-gs-preview="${idx}" title="Xem nhanh ảnh thực tế & mã vạch ngay bên cạnh">👁️ Xem</button>
            <button class="btn btn-outline btn-sm" data-gs-copy="${idx}" title="Copy thông tin đối soát gửi Zalo">📋</button>
            <button class="btn btn-dark btn-sm" data-gs-goto="${idx}" title="Nhảy thẳng tới Kiện & Folder này">🎯 Mở</button>
          </td>
        </tr>
      `;
    }).join("");
  }

  async function showGsEvidencePreview(rec) {
    if (!rec) return;
    const ship = (state.currentShipment && state.currentShipment.id === rec.shipmentId)
      ? state.currentShipment
      : await window.StorageDB.getShipmentById(rec.shipmentId);
    if (!ship) return;
    const item = (ship.items || []).find((i) => i.id === rec.itemId);
    if (!item) return;

    state.gsPreviewTarget = { ship, item, rec };
    $("gsEvidencePane").style.display = "block";
    $("gsEvTitle").textContent = `📦 ${ship.code} / #${item.folderId} — ${item.code}`;
    $("gsEvMeta").innerHTML = `
      <div><strong>Tên VT:</strong> ${escapeHtml(item.name)}</div>
      ${item.spec ? `<div><strong>Quy cách/SN:</strong> ${escapeHtml(item.spec)}</div>` : ""}
      <div><strong>SL Xuất:</strong> ${escapeHtml(rec.actualQty)} / ${escapeHtml(rec.qty)} ${escapeHtml(item.unit || "cái")}</div>
      ${ship.driveShipmentFolderUrl ? `<div><a href="${escapeHtml(ship.driveShipmentFolderUrl)}" target="_blank" rel="noopener" style="color:#0284c7;font-weight:700">☁️ Mở thư mục kiện trên Google Drive ↗</a></div>` : ""}
    `;

    const photos = item.photos || [];
    const safeShip = window.ReportExporter.sanitizeWinName(ship.code, "KIEN");
    const safeCode = window.ReportExporter.sanitizeWinName(item.code, "VT");

    if (!photos.length) {
      $("gsEvPhotos").innerHTML = `<div style="grid-column:1/-1;padding:12px;text-align:center;color:#94a3b8;border:1px dashed #cbd5e1;border-radius:6px">Vật tư này chưa chụp ảnh thực tế</div>`;
    } else {
      $("gsEvPhotos").innerHTML = photos.map((p, pIdx) =>
        `<img src="${p.dataUrl}" alt="Ảnh ${pIdx + 1}" data-gs-zoom="${pIdx}" title="Click để phóng to Full HD" />`
      ).join("");
    }

    const bcUrl = window.BarcodeEngine.renderShipmentMasterBarcodeDataURL(ship, ship.labelDesign);
    $("gsEvBarcodeImg").src = bcUrl;
    state.gsPreviewTarget.bcUrl = bcUrl;
    state.gsPreviewTarget.vehBcFilename = window.BarcodeEngine.getVehicleBarcodeFilename(ship);
    state.gsPreviewTarget.filePrefix = `${safeShip}_${item.folderId}_${safeCode}`;
  }

  async function decodeBarcodeFromImageFile(file) {
    if (!file) return;
    const banner = $("gsDecodedBanner");
    banner.style.display = "block";
    banner.textContent = "⏳ Đang phân tích & giải mã ảnh Barcode/QR...";

    try {
      const img = await loadFileAsImage(file);
      let decodedRaw = "";

      if (typeof window.BarcodeDetector !== "undefined") {
        const detector = new window.BarcodeDetector();
        const codes = await detector.detect(img);
        decodedRaw = pickBestDetectedBarcode(codes);
      }

      // Smart fallback: extract vehicle/code from standard filename like barcode_xe_Xe-S2.png
      if (!decodedRaw && file.name) {
        const m = file.name.match(/barcode_(?:xe_)?([A-Za-z0-9_-]+)\./i);
        if (m && m[1]) decodedRaw = m[1].replace(/-/g, " ");
      }

      if (!decodedRaw) {
        banner.style.background = "#fee2e2";
        banner.style.borderColor = "#fca5a5";
        banner.style.color = "#991b1b";
        banner.textContent = "⚠️ Không đọc được mã vạch từ ảnh này (Ảnh quá mờ hoặc trình duyệt không hỗ trợ BarcodeDetector — hãy thử trên Chrome/Edge hoặc gõ trực tiếp mã hiển thị trên ảnh).";
        return;
      }

      banner.style.background = "#f0fdf4";
      banner.style.borderColor = "#86efac";
      banner.style.color = "#166534";
      banner.textContent = `🧬 Đã giải mã thành công dữ liệu trong ảnh: "${decodedRaw.replace(/\n/g, " | ")}"`;

      $("gsQueryInput").value = decodedRaw;
      runGlobalSearch();
      if (state.gsCurrentResults.length > 0) {
        playBeep(1160, 120);
        await showGsEvidencePreview(state.gsCurrentResults[0]);
      }
    } catch (err) {
      banner.style.background = "#fee2e2";
      banner.style.color = "#991b1b";
      banner.textContent = "❌ Lỗi đọc ảnh: " + err.message;
    }
  }

  // ======================= DISK SYNC & EXPORTS =======================

  async function connectDiskFolder() {
    if (typeof window.showDirectoryPicker !== "function") {
      showToast("Trình duyệt không hỗ trợ gắn trực tiếp ổ cứng (Hãy dùng Chrome/Edge hoặc đẩy lên Google Drive / Xuất ZIP).", "error");
      return false;
    }
    try {
      const handle = await window.showDirectoryPicker({ mode: "readwrite" });
      state.dirHandle = handle;
      $("syncStatusText").textContent = handle.name;
      showToast(`Đã gắn thư mục ổ cứng "${handle.name}"! Chụp tới đâu tự lưu tới đó.`, "success");
      return true;
    } catch (err) {
      if (err && err.name !== "AbortError") {
        showToast("Không thể chọn thư mục: " + err.message, "error");
      }
      return false;
    }
  }

  async function syncAllToFolderNow() {
    if (!state.currentShipment) return;
    if (!state.dirHandle) {
      const ok = await connectDiskFolder();
      if (!ok) return;
    }
    const btn = $("btnSyncLocalDiskFromModal");
    const origText = btn ? btn.textContent : "";
    if (btn) btn.disabled = true;
    try {
      const rootName = await window.ReportExporter.syncFullShipmentToDisk(
        state.dirHandle,
        state.currentShipment,
        (cur, total, item) => {
          if (btn) btn.textContent = `⏳ Đang lưu ${cur}/${total} (${item.folderId})...`;
        }
      );
      playBeep(1040, 130);
      showToast(`🎉 Đã lưu toàn bộ cây thư mục "${rootName}" vào "${state.dirHandle.name}"!`, "success");
    } catch (err) {
      showToast("Lỗi khi ghi thư mục: " + err.message, "error");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  }

  async function exportZipNow() {
    if (!state.currentShipment) return;
    showToast("⏳ Đang đóng gói file ZIP...", "info");
    try {
      const zipName = await window.ReportExporter.exportShipmentZip(state.currentShipment);
      playBeep(1040, 130);
      showToast(`🎉 Đã xuất file "${zipName}"!`, "success");
    } catch (err) {
      showToast("Lỗi xuất ZIP: " + err.message, "error");
    }
  }

  function downloadCsvOnly() {
    if (!state.currentShipment) return;
    const csv = window.ReportExporter.buildPackingListCSV(state.currentShipment);
    const rootName = window.ReportExporter.getShipmentRootName(state.currentShipment);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `BANG_KE_${rootName}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  // ======================= IMPORT EXCEL / CSV / JSON =======================

  async function processImportedFileObject(file) {
    if (!file) return;
    const ext = (file.name.split(".").pop() || "").toLowerCase();

    if (ext === "json") {
      try {
        const text = await file.text();
        const importedShip = JSON.parse(text);
        if (!importedShip || !importedShip.code || !Array.isArray(importedShip.items)) {
          throw new Error("File JSON không phải định dạng kiện hàng Xuất Hàng Pro.");
        }
        const exists = state.summaries.find((s) => s.id === importedShip.id);
        if (exists) {
          if (!confirm(`Kiện "${importedShip.code}" đã có trên máy. Ghi đè bản từ file JSON?`)) {
            importedShip.id = `ship_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            importedShip.code = `${importedShip.code}-COPY`;
          }
        }
        const sum = await window.StorageDB.saveShipment(importedShip);
        upsertSummaryInList(sum);
        await loadAndSwitchShipment(importedShip.id);
        $("modalImport").classList.remove("open");
        showToast(`🎉 Đã khôi phục kiện "${importedShip.code}" (${importedShip.items.length} VT)!`, "success");
      } catch (err) {
        showToast("Lỗi mở file JSON: " + err.message, "error");
      }
      return;
    }

    if (!checkNotLocked()) return;
    $("importFileStatus").textContent = `⏳ Đang đọc "${file.name}"...`;
    try {
      const prefix = (state.currentShipment && state.currentShipment.prefix) || "VT";
      const parsed = await window.ExcelCSV.parseFileDetailed(file, prefix, 1);
      await handleDetailedImportResult(parsed, file.name);
    } catch (err) {
      $("importFileStatus").textContent = "";
      showToast("Lỗi đọc file: " + err.message, "error");
    }
  }

  function applyImportedItems(newItems) {
    if (!checkNotLocked()) return;
    const ship = state.currentShipment;
    if (!ship || !newItems.length) {
      showToast("Không tìm thấy dòng vật tư hợp lệ nào.", "error");
      return;
    }
    const modeEl = document.querySelector('input[name="importMode"]:checked');
    const mode = modeEl ? modeEl.value : "replace";

    if (mode === "append" && ship.items && ship.items.length > 0) {
      newItems.forEach((it) => {
        it.folderId = getNextAvailableFolderId(ship.items);
        it.driveSynced = false;
        ship.items.push(it);
      });
    } else {
      newItems.forEach((it) => { it.driveSynced = false; });
      ship.items = newItems;
    }

    state.selectedId = ship.items[0].id;
    persistCurrentShipment(true);
    $("modalImport").classList.remove("open");
    renderAll();
    showToast(`✅ Đã nạp thành công ${newItems.length} danh mục vật tư!`, "success");
  }

  async function handleDetailedImportResult(parsed, sourceName = "") {
    if (!parsed || !parsed.items || !parsed.items.length) {
      showToast("Không tìm thấy dòng vật tư hợp lệ nào.", "error");
      return;
    }

    const crateNames = Object.keys(parsed.cratesMap || {});
    if (parsed.hasCrateColumn && crateNames.length >= 1) {
      const confirmMulti = confirm(
        `Phát hiện cột "Mã Kiện" gồm ${crateNames.length} kiện hàng (${crateNames.slice(0, 5).join(", ")}${crateNames.length > 5 ? "..." : ""}) với tổng cộng ${parsed.items.length} vật tư.\n\nNhấn OK để TỰ ĐỘNG TÁCH THÀNH ${crateNames.length} KIỆN HÀNG RIÊNG BIỆT.\nNhấn Cancel nếu chỉ muốn gộp vào kiện hiện tại.`
      );
      if (confirmMulti) {
        const baseShip = state.currentShipment || {};
        const batchGroup = baseShip.batchGroup || (sourceName ? window.ReportExporter.sanitizeWinName(sourceName.replace(/\.[^.]+$/, ""), "") : `LO-${new Date().toISOString().slice(0, 10)}`);
        let firstCrateId = null;

        for (const cCode of crateNames) {
          const cItems = parsed.cratesMap[cCode];
          cItems.forEach((it) => { it.driveSynced = false; });
          const crateObj = createDefaultShipment(cCode, 0, baseShip.prefix || "VT", {
            batchGroup,
            customer: baseShip.customer || "",
            date: baseShip.date || new Date().toISOString().slice(0, 10),
            staff: state.operatorName || baseShip.staff || ""
          });
          crateObj.items = cItems;
          const sum = await window.StorageDB.saveShipment(crateObj);
          upsertSummaryInList(sum);
          if (!firstCrateId) firstCrateId = crateObj.id;
        }

        if (firstCrateId) await loadAndSwitchShipment(firstCrateId);
        $("modalImport").classList.remove("open");
        showToast(`🎉 Đã tự động tách & tạo ${crateNames.length} kiện hàng (${parsed.items.length} vật tư)!`, "success");
        return;
      }
    }

    applyImportedItems(parsed.items);
  }

  // ======================= EVENT BINDINGS =======================

  function bindEvents() {
    // Global Retrieval & Audit Center bindings
    $("btnOpenGlobalSearch").addEventListener("click", () => openGlobalSearchModal(""));
    $("gsQueryInput").addEventListener("input", runGlobalSearch);
    $("gsBatchSelect").addEventListener("change", runGlobalSearch);
    $("gsStatusSelect").addEventListener("change", runGlobalSearch);
    $("gsDateFrom").addEventListener("change", runGlobalSearch);
    $("gsDateTo").addEventListener("change", runGlobalSearch);

    $("btnResetGlobalSearch").addEventListener("click", () => {
      $("gsQueryInput").value = "";
      $("gsBatchSelect").value = "__ALL__";
      $("gsStatusSelect").value = "all";
      $("gsDateFrom").value = "";
      $("gsDateTo").value = "";
      $("gsDecodedBanner").style.display = "none";
      runGlobalSearch();
    });

    $("btnExportSearchCsv").addEventListener("click", () => {
      if (!state.gsCurrentResults.length) {
        showToast("Không có dữ liệu nào trong danh sách kết quả để xuất.", "error");
        return;
      }
      window.ReportExporter.exportGlobalSearchCSV(state.gsCurrentResults);
      showToast(`📊 Đã xuất ${state.gsCurrentResults.length} dòng kết quả tra cứu ra file Excel (.CSV)!`, "success");
    });

    $("inpDecodeBarcodeImg").addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0];
      await decodeBarcodeFromImageFile(f);
      e.target.value = "";
    });

    // Support Ctrl+V pasting a screenshot of a barcode directly from Zalo/Clipboard into Global Search!
    document.addEventListener("paste", async (e) => {
      if (!$("modalGlobalSearch").classList.contains("open")) return;
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.startsWith("image/")) {
          e.preventDefault();
          const blob = items[i].getAsFile();
          await decodeBarcodeFromImageFile(blob);
          return;
        }
      }
    });

    $("gsResultsBody").addEventListener("click", async (e) => {
      const prevBtn = e.target.closest("[data-gs-preview]");
      if (prevBtn) {
        const rec = state.gsCurrentResults[parseInt(prevBtn.getAttribute("data-gs-preview"), 10)];
        await showGsEvidencePreview(rec);
        return;
      }

      const copyBtn = e.target.closest("[data-gs-copy]");
      if (copyBtn) {
        const rec = state.gsCurrentResults[parseInt(copyBtn.getAttribute("data-gs-copy"), 10)];
        if (rec) await copyTextToClipboard(buildProofClipboardText(rec));
        return;
      }

      const gotoBtn = e.target.closest("[data-gs-goto]");
      if (gotoBtn) {
        const rec = state.gsCurrentResults[parseInt(gotoBtn.getAttribute("data-gs-goto"), 10)];
        if (rec) {
          await loadAndSwitchShipment(rec.shipmentId);
          state.selectedId = rec.itemId;
          state.expandedIds.add(rec.itemId);
          $("modalGlobalSearch").classList.remove("open");
          renderAll();
          if (window.innerWidth <= 820) switchMobileTab("center");
          showToast(`🎯 Đã mở kiện ${rec.shipmentCode} → Folder #${rec.folderId}`, "success");
        }
      }
    });

    $("btnCloseGsEvidence").addEventListener("click", () => {
      $("gsEvidencePane").style.display = "none";
    });

    $("gsEvPhotos").addEventListener("click", (e) => {
      const img = e.target.closest("[data-gs-zoom]");
      if (!img || !state.gsPreviewTarget) return;
      const { ship, item, filePrefix } = state.gsPreviewTarget;
      const gallery = (item.photos || []).map((p, idx) => ({
        src: p.dataUrl,
        caption: `${ship.code} / #${item.folderId} (${item.code} - ${item.name}) / anh_${String(idx + 1).padStart(2, "0")}.jpg • ${p.capturedAt || ""}${p.capturedBy ? " • NV: " + p.capturedBy : ""}`,
        filename: `${filePrefix}_anh_${String(idx + 1).padStart(2, "0")}.jpg`
      }));
      openLightboxGallery(gallery, parseInt(img.getAttribute("data-gs-zoom"), 10));
    });

    $("btnGsEvDownloadAll").addEventListener("click", () => {
      if (!state.gsPreviewTarget) return;
      const { item, bcUrl, vehBcFilename, filePrefix } = state.gsPreviewTarget;
      const photos = item.photos || [];
      photos.forEach((p, idx) => {
        const a = document.createElement("a");
        a.href = p.dataUrl;
        a.download = `${filePrefix}_anh_${String(idx + 1).padStart(2, "0")}.jpg`;
        a.click();
      });
      if (bcUrl) {
        const a = document.createElement("a");
        a.href = bcUrl;
        a.download = vehBcFilename || `${filePrefix}_barcode_xe.png`;
        a.click();
      }
      showToast(`⬇️ Đã tải xuống ${photos.length} ảnh thực tế + 1 ảnh Mã vạch Chuyến xe!`, "success");
    });

    $("btnGsEvCopyProof").addEventListener("click", async () => {
      if (state.gsPreviewTarget && state.gsPreviewTarget.rec) {
        await copyTextToClipboard(buildProofClipboardText(state.gsPreviewTarget.rec));
      }
    });

    $("btnCopyItemProof").addEventListener("click", async () => {
      const ship = state.currentShipment;
      const item = getActiveItem();
      if (!ship || !item) return;
      const p0 = (item.photos && item.photos[0]) || null;
      const rec = {
        batchGroup: ship.batchGroup || "",
        shipmentCode: ship.code,
        customer: ship.customer || "",
        folderId: item.folderId,
        code: item.code,
        name: item.name,
        spec: item.spec || "",
        qty: item.qty,
        actualQty: item.actualQty !== undefined ? item.actualQty : item.qty,
        unit: item.unit || "cái",
        status: item.status,
        photoCount: (item.photos || []).length,
        capturedAt: p0 ? p0.capturedAt : "",
        capturedBy: p0 ? (p0.capturedBy || ship.staff) : ship.staff,
        note: item.note || "",
        driveUrl: ship.driveShipmentFolderUrl || ""
      };
      await copyTextToClipboard(buildProofClipboardText(rec));
    });

    // Export Dropdown Toggle
    $("btnToggleExportMenu").addEventListener("click", (e) => {
      e.stopPropagation();
      $("exportDropdownMenu").classList.toggle("open");
    });
    document.addEventListener("click", () => {
      $("exportDropdownMenu").classList.remove("open");
    });

    $("btnExportCsvOnly").addEventListener("click", downloadCsvOnly);
    $("btnSplitRemainingToNewCrate").addEventListener("click", splitUnphotographedToNewCrate);

    // Operator Name & Timemark Location / GPS
    $("inpActiveOperator").addEventListener("input", (e) => {
      state.operatorName = e.target.value.trim();
      window.StorageDB.setSetting("operatorName", state.operatorName);
      if (state.currentShipment && !state.currentShipment.staff && state.operatorName) {
        state.currentShipment.staff = state.operatorName;
        persistCurrentShipment();
      }
      updateLiveTimemarkDetails();
    });

    $("inpTimemarkLoc").addEventListener("input", (e) => {
      state.timemarkLoc = e.target.value.trim();
      window.StorageDB.setSetting("timemarkLoc", state.timemarkLoc);
      updateLiveTimemarkDetails();
    });

    $("chkWatermark").addEventListener("change", () => {
      updateLiveTimemarkDetails();
    });

    $("btnGetGpsLoc").addEventListener("click", () => {
      if (!navigator.geolocation) {
        showToast("Trình duyệt không hỗ trợ định vị GPS.", "error");
        return;
      }
      const btn = $("btnGetGpsLoc");
      btn.textContent = "...";
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = pos.coords.latitude.toFixed(5);
          const lng = pos.coords.longitude.toFixed(5);
          state.timemarkLoc = `GPS: ${lat}, ${lng}`;
          $("inpTimemarkLoc").value = state.timemarkLoc;
          window.StorageDB.setSetting("timemarkLoc", state.timemarkLoc);
          updateLiveTimemarkDetails();
        updateFullscreenCamHud();
          btn.textContent = "GPS";
          showToast(`📍 Đã gắn tọa độ Timemark: ${lat}, ${lng}`, "success");
        },
        (err) => {
          btn.textContent = "GPS";
          showToast("Không lấy được GPS: " + (err.message || "Hãy cấp quyền Vị trí trên trình duyệt"), "error");
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    });

    // Mobile Tabs, Tools Bottom-Sheet, Quick Item Strip & Touch Swipe Gestures
    function closeMobileDrawer() {
      $("headerActionsDrawer").classList.remove("mob-open");
      if ($("mobDrawerBackdrop")) $("mobDrawerBackdrop").classList.remove("mob-open");
    }

    $("btnMobileMenu").addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = !$("headerActionsDrawer").classList.contains("mob-open");
      $("headerActionsDrawer").classList.toggle("mob-open", willOpen);
      if ($("mobDrawerBackdrop")) $("mobDrawerBackdrop").classList.toggle("mob-open", willOpen);
    });

    if ($("mobDrawerBackdrop")) {
      $("mobDrawerBackdrop").addEventListener("click", closeMobileDrawer);
    }

    $("btnCloseMobileMenu").addEventListener("click", closeMobileDrawer);

    if ($("btnMobQuickSync")) {
      $("btnMobQuickSync").addEventListener("click", () => {
        $("btnSyncDriveNow").click();
      });
    }

    if ($("mobileItemStrip")) {
      $("mobileItemStrip").addEventListener("click", (e) => {
        if (e.target.closest("[data-mob-create-ship]")) {
          $("btnNewShipment").click();
          return;
        }
        if (e.target.closest("[data-mob-pill-add]")) {
          quickAddOneItem(false);
          return;
        }
        const pill = e.target.closest("[data-mob-pill-id]");
        if (pill) {
          const sid = pill.getAttribute("data-mob-pill-id");
          state.selectedId = sid;
          state.explicitOverviewClick = (sid === OVERVIEW_ID);
          if (sid !== OVERVIEW_ID) state.expandedIds.add(sid);
          renderAll();
          const item = getActiveItem();
          if (item) speakItemAloud(item);
        }
      });
    }

    if ($("btnToggleAdvFieldsMob")) {
      $("btnToggleAdvFieldsMob").addEventListener("click", () => {
        const wrap = $("advItemFieldsWrap");
        if (!wrap) return;
        const isOpen = wrap.classList.toggle("mob-adv-open");
        const arrow = $("mobAdvToggleArrow");
        if (arrow) arrow.textContent = isOpen ? "▴" : "▾";
        renderActiveWorkspace();
      });
    }

    if ($("btnMobQuickDeleteItem")) {
      $("btnMobQuickDeleteItem").addEventListener("click", () => $("btnDeleteItem").click());
    }
    if ($("btnMobCopyProofAlias")) {
      $("btnMobCopyProofAlias").addEventListener("click", () => $("btnCopyItemProof").click());
    }
    if ($("btnMobSpeakAlias")) {
      $("btnMobSpeakAlias").addEventListener("click", () => $("btnSpeakCurrentItem").click());
    }
    if ($("btnMobMoveCrateAlias")) {
      $("btnMobMoveCrateAlias").addEventListener("click", () => $("btnMoveItemCrate").click());
    }

    $("btnMobCrateMgrAlias").addEventListener("click", () => {
      closeMobileDrawer();
      $("btnOpenCrateManager").click();
    });

    $("btnMobEditCrateAlias").addEventListener("click", () => {
      closeMobileDrawer();
      $("btnEditShipment").click();
    });

    $("btnMobSearchTab").addEventListener("click", () => {
      closeMobileDrawer();
      openGlobalSearchModal("");
    });

    $("btnToggleCamOptsMob").addEventListener("click", () => {
      $("cameraTogglesBar").classList.toggle("mob-opts-open");
    });

    // Auto-close mobile drawer when clicking action buttons inside it
    ["btnOpenGlobalSearch", "btnOpenQuickTable", "btnOpenImport", "btnDriveSettings", "btnSyncDriveNow", "btnExportZip", "btnExportCsvOnly", "btnHandoverReport", "btnSplitRemainingToNewCrate"].forEach((id) => {
      if ($(id)) $(id).addEventListener("click", closeMobileDrawer);
    });

    document.querySelectorAll(".mob-tab[data-mob-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeMobileDrawer();
        switchMobileTab(btn.getAttribute("data-mob-tab"));
      });
    });

    // Touch Swipe Left/Right on Active Item Nav Bar & Lightbox for 1-handed smartphone use!
    function attachHorizontalSwipe(el, onSwipeLeft, onSwipeRight) {
      if (!el) return;
      let startX = 0;
      let startY = 0;
      el.addEventListener("touchstart", (e) => {
        if (!e.touches || e.touches.length !== 1) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
      }, { passive: true });
      el.addEventListener("touchend", (e) => {
        if (!e.changedTouches || !e.changedTouches.length) return;
        const dx = e.changedTouches[0].clientX - startX;
        const dy = e.changedTouches[0].clientY - startY;
        if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.6) {
          if (dx < 0) onSwipeLeft();
          else onSwipeRight();
        }
      }, { passive: true });
    }

    attachHorizontalSwipe(
      document.querySelector(".active-nav-bar"),
      () => selectAdjacentItem(1),
      () => selectAdjacentItem(-1)
    );
    attachHorizontalSwipe(
      $("lightbox"),
      () => stepLightbox(1),
      () => stepLightbox(-1)
    );

    // Shipment Switcher
    $("shipmentSelect").addEventListener("change", async (e) => {
      await loadAndSwitchShipment(e.target.value);
    });
    $("btnPrevCrate").addEventListener("click", () => switchAdjacentCrate(-1));
    $("btnNextCrate").addEventListener("click", () => switchAdjacentCrate(1));

    // Lock / Unlock
    $("btnToggleLockCrate").addEventListener("click", toggleLockCurrentCrate);
    $("btnUnlockFromBanner").addEventListener("click", toggleLockCurrentCrate);

    // Folder Naming
    $("folderNamingSelect").addEventListener("change", (e) => {
      if (!state.currentShipment) return;
      state.currentShipment.folderNaming = e.target.value;
      (state.currentShipment.items || []).forEach((it) => { it.driveSynced = false; });
      persistCurrentShipment();
      renderAll();
    });

    // Excel-like Quick Table Editor
    $("btnOpenQuickTable").addEventListener("click", openQuickTableModal);
    $("btnQuickTableAddRow").addEventListener("click", () => {
      const added = quickAddOneItem(true);
      if (added) {
        $("quickTableCrateLabel").textContent = `${state.currentShipment.code} — ${state.currentShipment.items.length} vật tư`;
        renderQuickTableRows();
        const inputs = document.querySelectorAll('#quickTableBody input[data-qt-prop="name"]');
        if (inputs.length) inputs[inputs.length - 1].focus();
      }
    });

    $("quickTableBody").addEventListener("input", (e) => {
      const inp = e.target.closest("input[data-qt-prop]");
      if (!inp || !state.currentShipment) return;
      if (!checkNotLocked()) return;
      const rIdx = parseInt(inp.getAttribute("data-qt-row"), 10);
      const prop = inp.getAttribute("data-qt-prop");
      const item = state.currentShipment.items[rIdx];
      if (!item) return;

      let val = inp.value;
      if (prop === "qty" || prop === "actualQty") {
        val = val === "" ? "" : Number(val);
      }
      item[prop] = val;
      item.driveSynced = false;
      if ((prop === "actualQty" || prop === "qty") && item.actualQty !== "") {
        item.status = Number(item.actualQty) < Number(item.qty) ? "issue" : (item.status === "issue" ? "ok" : item.status);
      }
      persistCurrentShipment();
      renderStats();
      renderFolderTree();
      if (state.selectedId === item.id) renderActiveWorkspace();
      else renderBarcodePanel(getActiveItem());
    });

    // Press Enter or Down/Up Arrow in Quick Table to move vertically like Excel!
    $("quickTableBody").addEventListener("keydown", (e) => {
      const inp = e.target.closest("input[data-qt-prop]");
      if (!inp) return;
      if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const prop = inp.getAttribute("data-qt-prop");
        const curRow = parseInt(inp.getAttribute("data-qt-row"), 10);
        const nextRow = e.key === "ArrowUp" ? curRow - 1 : curRow + 1;
        const nextEl = document.querySelector(`#quickTableBody input[data-qt-prop="${prop}"][data-qt-row="${nextRow}"]`);
        if (nextEl) {
          nextEl.focus();
          nextEl.select();
        } else if (e.key === "Enter" && nextRow >= (state.currentShipment.items || []).length) {
          $("btnQuickTableAddRow").click();
        }
      }
    });

    $("quickTableBody").addEventListener("click", (e) => {
      const jumpBtn = e.target.closest("[data-qt-jump]");
      if (jumpBtn) {
        state.selectedId = jumpBtn.getAttribute("data-qt-jump");
        state.expandedIds.add(state.selectedId);
        $("modalQuickTable").classList.remove("open");
        renderAll();
        if (window.innerWidth <= 820) switchMobileTab("center");
      }
    });

    // Move Single Item Modal
    $("btnMoveItemCrate").addEventListener("click", openMoveItemModal);
    $("btnConfirmMoveItem").addEventListener("click", confirmMoveItemToCrate);

    // Multi-Crate Manager Modal
    $("btnOpenCrateManager").addEventListener("click", () => {
      $("bulkCreateBox").style.display = "none";
      $("teamDriveBox").style.display = "none";
      renderCrateManagerModal();
      $("modalCrateManager").classList.add("open");
    });

    $("crateBatchFilter").addEventListener("change", renderCrateManagerModal);
    $("crateSearchInput").addEventListener("input", renderCrateManagerModal);

    $("btnPullFromTeamDrive").addEventListener("click", async () => {
      if (!window.GDriveSync.isConfigured()) {
        $("modalCrateManager").classList.remove("open");
        $("btnDriveSettings").click();
        showToast("Hãy kết nối Google Drive trước để xem kiện hàng của đồng nghiệp!", "info");
        return;
      }
      const box = $("teamDriveBox");
      const content = $("teamDriveListContent");
      box.style.display = "block";
      content.innerHTML = `<div style="padding:10px;color:#0369a1;font-weight:600">⏳ Đang quét các kiện hàng trên thư mục Google Drive "Xuất Hàng"...</div>`;

      try {
        const remoteCrates = await window.GDriveSync.listRemoteCrates();
        if (!remoteCrates.length) {
          content.innerHTML = `<div style="padding:10px;color:#64748b">Chưa có kiện hàng nào trên Google Drive.</div>`;
          return;
        }
        content.innerHTML = remoteCrates.map((rc) => `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 8px;border-bottom:1px solid #dcfce7;gap:8px">
            <div>
              <strong style="font-family:Consolas,monospace">${escapeHtml(rc.batchGroup ? `[${rc.batchGroup}] ` : "")}${escapeHtml(rc.folderName)}</strong>
              <span style="font-size:11px;color:#64748b;margin-left:6px">${escapeHtml(rc.updatedAt ? rc.updatedAt.slice(0, 16).replace("T", " ") : "")}</span>
            </div>
            <div style="display:flex;gap:6px">
              <a href="${escapeHtml(rc.folderUrl)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm" style="text-decoration:none">↗️ Drive</a>
              <button class="btn btn-success btn-sm" data-pull-json="${escapeHtml(rc.jsonFileId)}">📥 Tải về máy</button>
            </div>
          </div>
        `).join("");
      } catch (err) {
        content.innerHTML = `<div style="padding:10px;color:#dc2626">❌ Lỗi quét Drive: ${escapeHtml(err.message)}</div>`;
      }
    });

    $("btnCloseTeamDriveBox").addEventListener("click", () => {
      $("teamDriveBox").style.display = "none";
    });

    $("teamDriveListContent").addEventListener("click", async (e) => {
      const pullBtn = e.target.closest("[data-pull-json]");
      if (!pullBtn) return;
      const jsonId = pullBtn.getAttribute("data-pull-json");
      const orig = pullBtn.textContent;
      pullBtn.disabled = true;
      pullBtn.textContent = "⏳ Đang tải...";
      try {
        const pulledShip = await window.GDriveSync.pullRemoteCrate(jsonId);
        const sum = await window.StorageDB.saveShipment(pulledShip);
        upsertSummaryInList(sum);
        await loadAndSwitchShipment(pulledShip.id);
        renderCrateManagerModal();
        playBeep(1080, 120);
        showToast(`📥 Đã tải kiện "${pulledShip.code}" (${(pulledShip.items || []).length} VT) từ Drive về máy!`, "success");
        pullBtn.textContent = "✓ Đã tải";
      } catch (err) {
        showToast("Lỗi tải kiện: " + err.message, "error");
        pullBtn.disabled = false;
        pullBtn.textContent = orig;
      }
    });

    $("btnToggleBulkCreate").addEventListener("click", () => {
      const box = $("bulkCreateBox");
      box.style.display = box.style.display === "none" ? "block" : "none";
      if (box.style.display === "block") {
        $("bulkBatchName").value = (state.currentShipment && state.currentShipment.batchGroup) || `LO-${new Date().toISOString().slice(0, 10)}`;
        $("bulkStartNum").value = String(state.summaries.length + 1);
      }
    });

    $("btnCancelBulkCreate").addEventListener("click", () => {
      $("bulkCreateBox").style.display = "none";
    });

    $("btnRunBulkCreate").addEventListener("click", async () => {
      const batchGroup = $("bulkBatchName").value.trim();
      const cratePrefix = $("bulkCratePrefix").value.trim() || "KIEN-";
      const startNum = Math.max(1, parseInt($("bulkStartNum").value, 10) || 1);
      const crateCount = Math.max(1, Math.min(200, parseInt($("bulkCrateCount").value, 10) || 10));
      const itemsPerCrate = Math.max(0, Math.min(500, parseInt($("bulkItemsPerCrate").value, 10) || 0));
      const customer = $("bulkCustomer").value.trim();
      const today = new Date().toISOString().slice(0, 10);

      let firstId = null;
      let firstCode = "";
      let lastCode = "";
      for (let i = 0; i < crateCount; i++) {
        const cNum = String(startNum + i).padStart(3, "0");
        const code = `${cratePrefix}${cNum}`;
        if (i === 0) firstCode = code;
        lastCode = code;
        const s = createDefaultShipment(code, itemsPerCrate, "VT", {
          batchGroup,
          customer,
          date: today,
          staff: state.operatorName,
          useSamples: false
        });
        const sum = await window.StorageDB.saveShipment(s);
        upsertSummaryInList(sum);
        if (!firstId) firstId = s.id;
      }

      if (firstId) await loadAndSwitchShipment(firstId);
      $("bulkCreateBox").style.display = "none";
      renderCrateManagerModal();
      showToast(`🎉 Đã tạo hàng loạt ${crateCount} kiện (${firstCode} → ${lastCode})!`, "success");
    });

    $("btnNewCrateFromMgr").addEventListener("click", () => {
      $("modalCrateManager").classList.remove("open");
      $("btnNewShipment").click();
    });

    $("btnImportMultiExcelFromMgr").addEventListener("click", () => {
      $("modalCrateManager").classList.remove("open");
      $("btnOpenImport").click();
      const fileTab = document.querySelector('.import-tab[data-itab="file"]');
      if (fileTab) fileTab.click();
    });

    $("crateTableBody").addEventListener("click", async (e) => {
      const openBtn = e.target.closest("[data-open-crate]");
      if (openBtn) {
        await loadAndSwitchShipment(openBtn.getAttribute("data-open-crate"));
        $("modalCrateManager").classList.remove("open");
        return;
      }

      const cloneBtn = e.target.closest("[data-clone-crate]");
      if (cloneBtn) {
        await cloneCrateTemplate(cloneBtn.getAttribute("data-clone-crate"));
        return;
      }

      const delBtn = e.target.closest("[data-del-crate]");
      if (delBtn) {
        const id = delBtn.getAttribute("data-del-crate");
        const found = state.summaries.find((s) => s.id === id);
        if (!found || !confirm(`Xóa "${found.vehicle || found.code}" (${found.itemCount} vật tư)?`)) return;
        await window.StorageDB.deleteShipment(id);
        state.summaries = state.summaries.filter((s) => s.id !== id);
        if (state.summaries.length === 0) {
          state.currentShipment = null;
          state.selectedId = null;
          renderAll();
        } else if (state.currentShipment && state.currentShipment.id === id) {
          await loadAndSwitchShipment(state.summaries[0].id);
        } else {
          renderShipmentSelector();
        }
        renderCrateManagerModal();
      }
    });

    $("btnClearAllData").addEventListener("click", async () => {
      if (!state.summaries.length) {
        showToast("Hệ thống đã trống sạch sẵn rồi!", "info");
        return;
      }
      if (!confirm(`⚠️ XÓA SẠCH DỮ LIỆU:\nBạn có chắc chắn muốn xóa toàn bộ ${state.summaries.length} chuyến xe/kiện hàng trên máy này để làm mới từ đầu không?`)) {
        return;
      }
      await window.StorageDB.clearAllShipments();
      await window.StorageDB.setSetting("lastShipmentId", null);
      state.summaries = [];
      state.currentShipment = null;
      state.selectedId = null;
      state.expandedIds.clear();
      renderCrateManagerModal();
      renderAll();
      showToast("🧹 Đã xóa sạch toàn bộ dữ liệu! Hệ thống sẵn sàng chạy thực nghiệm.", "success");
    });

    $("btnSyncAllCratesDrive").addEventListener("click", async () => {
      const list = getCratesFilteredInManager();
      if (!list.length) return;
      if (!window.GDriveSync.isConfigured()) {
        $("modalCrateManager").classList.remove("open");
        $("btnDriveSettings").click();
        showToast("Hãy kết nối Google Drive trước để đồng bộ hàng loạt kiện!", "info");
        return;
      }
      const btn = $("btnSyncAllCratesDrive");
      const orig = btn.textContent;
      btn.disabled = true;
      try {
        await window.GDriveSync.syncMultipleShipmentsToDrive(
          list,
          (cIdx, cTotal, crateCode, step, total) => {
            btn.textContent = `☁️ Kiện ${cIdx}/${cTotal} (${crateCode}: ${step}/${total})...`;
            refreshDrivePillUI({ state: "uploading", text: `Kiện ${cIdx}/${cTotal}` });
          }
        );
        state.summaries = await window.StorageDB.getAllShipmentSummaries();
        if (state.currentShipment) {
          state.currentShipment = await window.StorageDB.getShipmentById(state.currentShipment.id);
        }
        refreshDrivePillUI({ state: "connected", text: `Đã lưu ${list.length} kiện ✓` });
        renderCrateManagerModal();
        renderAll();
        playBeep(1080, 150);
        showToast(`🎉 Đã đồng bộ nhanh ${list.length} kiện lên Google Drive!`, "success");
      } catch (err) {
        showToast("Lỗi đồng bộ loạt kiện: " + err.message, "error");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    $("btnExportAllCratesZip").addEventListener("click", async () => {
      const list = getCratesFilteredInManager();
      if (!list.length) return;
      const btn = $("btnExportAllCratesZip");
      const orig = btn.textContent;
      btn.disabled = true;
      try {
        const batchVal = $("crateBatchFilter").value;
        const title = (batchVal && batchVal !== "__ALL__" && batchVal !== "__NONE__")
          ? batchVal
          : `LO-XUAT-${list.length}-KIEN_${new Date().toISOString().slice(0, 10)}`;
        const zipName = await window.ReportExporter.exportMultiShipmentsZip(list, title, (cur, tot, code) => {
          btn.textContent = `⏳ Kiện ${cur}/${tot} (${code})...`;
        });
        playBeep(1040, 130);
        showToast(`🎉 Đã xuất file "${zipName}" gồm ${list.length} kiện hàng!`, "success");
      } catch (err) {
        showToast("Lỗi xuất ZIP đa kiện: " + err.message, "error");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    // New / Edit Vehicle & Crate Modal
    function populateProjectSuggestions() {
      const dl = $("projectSuggestions");
      if (!dl) return;
      const projects = Array.from(new Set(state.summaries.map((s) => (s.project || s.customer || "").trim()).filter(Boolean)));
      dl.innerHTML = projects.map((p) => `<option value="${escapeHtml(p)}"></option>`).join("");
    }

    $("btnNewShipment").addEventListener("click", () => {
      state.editingShipmentMode = "new";
      populateProjectSuggestions();
      $("modalShipmentTitle").textContent = "🚚 Thêm Chuyến Xe / Kiện Hàng Mới";
      $("shipDateInput").value = new Date().toISOString().slice(0, 10);
      $("shipCustomerInput").value = "";
      $("shipNoteInput").value = "";
      $("shipVehicleInput").value = "";
      delete $("shipVehicleInput").dataset.userTyped;
      $("shipCodeInput").value = "Kien-01";
      $("shipStaffInput").value = state.operatorName || (state.currentShipment && state.currentShipment.staff) || "";
      $("shipPrefixInput").value = "VT";
      $("folderNamingSelect").value = (state.currentShipment && state.currentShipment.folderNaming) || "id_only";
      $("shipInitialCount").value = "0";
      $("initialCountWrap").style.display = "block";
      $("btnDeleteShipment").style.display = "none";
      $("modalShipment").classList.add("open");
      setTimeout(() => $("shipCustomerInput").focus(), 60);
    });

    // Auto-suggest Vehicle name when typing Construction Project OR Note!
    function autoSuggestVehicleFromInputs() {
      if (state.editingShipmentMode !== "new" || $("shipVehicleInput").dataset.userTyped) return;
      const pVal = $("shipCustomerInput").value.trim();
      const nVal = $("shipNoteInput").value.trim();
      if (pVal) {
        const shortName = pVal.replace(/^công\s*trình\s*/i, "").trim();
        if (shortName) $("shipVehicleInput").value = `Xe ${shortName}`;
      } else if (nVal) {
        $("shipVehicleInput").value = `Xe giao lẻ`;
      }
    }
    $("shipCustomerInput").addEventListener("input", autoSuggestVehicleFromInputs);
    $("shipNoteInput").addEventListener("input", autoSuggestVehicleFromInputs);
    $("shipVehicleInput").addEventListener("input", () => {
      $("shipVehicleInput").dataset.userTyped = "1";
    });

    $("btnEditShipment").addEventListener("click", () => {
      const s = state.currentShipment;
      if (!s) return;
      state.editingShipmentMode = "edit";
      populateProjectSuggestions();
      $("modalShipmentTitle").textContent = "⚙️ Sửa Công Trình / Ghi Chú & Chuyến Xe";
      $("shipDateInput").value = s.date || new Date().toISOString().slice(0, 10);
      $("shipCustomerInput").value = s.project !== undefined ? s.project : (s.customer || "");
      $("shipNoteInput").value = s.shipmentNote || "";
      $("shipVehicleInput").value = s.vehicle || "";
      $("shipCodeInput").value = s.code || "Kien-01";
      $("shipStaffInput").value = s.staff || state.operatorName || "";
      $("shipPrefixInput").value = s.prefix || "VT";
      $("folderNamingSelect").value = s.folderNaming || "id_only";
      $("initialCountWrap").style.display = "none";
      $("btnDeleteShipment").style.display = "inline-flex";
      $("modalShipment").classList.add("open");
    });

    $("btnSaveShipment").addEventListener("click", async () => {
      const date = $("shipDateInput").value || new Date().toISOString().slice(0, 10);
      const project = $("shipCustomerInput").value.trim(); // Empty allowed! Falls back to shipmentNote!
      const shipmentNote = $("shipNoteInput").value.trim() || (!project ? "Xuất lẻ ngoài công trình" : "");
      const vehicle = $("shipVehicleInput").value.trim() || (project ? `Xe ${project.replace(/^công\s*trình\s*/i, "").trim()}` : "Xe xuất lẻ");
      const code = $("shipCodeInput").value.trim() || "Kien-01";
      const staff = $("shipStaffInput").value.trim();
      const prefix = $("shipPrefixInput").value.trim() || "VT";
      const folderNaming = $("folderNamingSelect").value || "id_only";
      delete $("shipVehicleInput").dataset.userTyped;

      if (state.editingShipmentMode === "new") {
        const count = Math.max(0, Math.min(2000, parseInt($("shipInitialCount").value, 10) || 0));
        const newShip = createDefaultShipment(code, count, prefix, {
          project,
          shipmentNote,
          customer: project || shipmentNote,
          batchGroup: project || shipmentNote,
          vehicle,
          date,
          staff,
          folderNaming,
          useSamples: false
        });
        const sum = await window.StorageDB.saveShipment(newShip);
        upsertSummaryInList(sum);
        await loadAndSwitchShipment(newShip.id);
        const mainTitle = project ? `🏗️ ${project}` : `📝 Ghi chú: ${shipmentNote}`;
        showToast(
          `Đã tạo "${mainTitle} ▸ 🚚 ${vehicle} (${code})" với ${count} vật tư!`,
          "success"
        );
      } else if (state.currentShipment) {
        state.currentShipment.date = date;
        state.currentShipment.project = project;
        state.currentShipment.shipmentNote = shipmentNote;
        state.currentShipment.customer = project || shipmentNote;
        state.currentShipment.batchGroup = project || shipmentNote;
        state.currentShipment.vehicle = vehicle;
        state.currentShipment.code = code;
        state.currentShipment.staff = staff;
        state.currentShipment.prefix = prefix;
        state.currentShipment.folderNaming = folderNaming;
        state.currentShipment.isDemoSeed = false;
        await persistCurrentShipment(true);
        showToast("Đã cập nhật Công trình / Ghi chú & Chuyến xe!", "success");
        renderAll();
      }
      $("modalShipment").classList.remove("open");
      if (state.pendingUploadFiles && state.pendingUploadFiles.length && state.currentShipment) {
        const queued = state.pendingUploadFiles;
        state.pendingUploadFiles = null;
        await handleUploadedFiles(queued);
      }
    });

    $("btnDeleteShipment").addEventListener("click", async () => {
      if (!state.currentShipment) return;
      if (!confirm(`Xóa "${state.currentShipment.vehicle || state.currentShipment.code}"?`)) return;
      const delId = state.currentShipment.id;
      await window.StorageDB.deleteShipment(delId);
      state.summaries = state.summaries.filter((s) => s.id !== delId);
      $("modalShipment").classList.remove("open");
      if (state.summaries.length > 0) {
        await loadAndSwitchShipment(state.summaries[0].id);
      } else {
        state.currentShipment = null;
        state.selectedId = null;
        renderAll();
      }
      showToast("Đã xóa chuyến xe / kiện hàng.", "info");
    });

    // Folder renumber & Quick add
    $("btnRenumberFolders").addEventListener("click", renumberCurrentShipmentFolders);
    $("btnQuickAddOne").addEventListener("click", () => quickAddOneItem(false));

    // Import Modal + Drag & Drop
    $("btnOpenImport").addEventListener("click", () => {
      if (state.currentShipment) $("genPrefixInput").value = state.currentShipment.prefix || "VT";
      $("importFileStatus").textContent = "";
      $("modalImport").classList.add("open");
    });

    document.querySelectorAll(".import-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".import-tab").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        const target = tab.getAttribute("data-itab");
        document.querySelectorAll(".itab-pane").forEach((p) => {
          p.style.display = p.id === `itab-${target}` ? "block" : "none";
        });
      });
    });

    $("btnRunAutoGen").addEventListener("click", () => {
      const count = Math.max(1, Math.min(2000, parseInt($("genCountInput").value, 10) || 50));
      const prefix = $("genPrefixInput").value.trim() || "VT";
      const tempShip = createDefaultShipment("TEMP", count, prefix, { useSamples: false });
      applyImportedItems(tempShip.items);
    });

    $("inpExcelFile").addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      await processImportedFileObject(file);
      e.target.value = "";
    });

    const dz = $("excelDropZone");
    ["dragenter", "dragover"].forEach((evName) => {
      dz.addEventListener(evName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dz.classList.add("drag-over");
      });
    });
    ["dragleave", "drop"].forEach((evName) => {
      dz.addEventListener(evName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dz.classList.remove("drag-over");
      });
    });
    dz.addEventListener("drop", async (e) => {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      await processImportedFileObject(file);
    });

    $("btnDownloadSampleCsv").addEventListener("click", () => window.ExcelCSV.generateSampleCSV());
    $("btnDownloadMultiCrateCsv").addEventListener("click", () => window.ExcelCSV.generateSampleMultiCrateCSV());

    $("btnRunPasteImport").addEventListener("click", async () => {
      if (!checkNotLocked()) return;
      const raw = $("txtPasteExcel").value;
      const prefix = (state.currentShipment && state.currentShipment.prefix) || "VT";
      const parsed = window.ExcelCSV.parsePastedDetailed(raw, prefix, 1);
      await handleDetailedImportResult(parsed, "");
    });

    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-close-modal");
        if (id === "modalBatchPhotos") {
          closeBatchPhotosModal();
          return;
        }
        if ($(id)) $(id).classList.remove("open");
      });
    });

    // Disk, Google Drive & Reports
    $("btnConnectFolder").addEventListener("click", async () => {
      const ok = await connectDiskFolder();
      if (ok && confirm("Ghi ngay toàn bộ cây thư mục kiện hiện tại ra ổ cứng luôn không?")) {
        await syncAllToFolderNow();
      }
    });
    $("btnSyncLocalDiskFromModal").addEventListener("click", syncAllToFolderNow);
    $("btnExportZip").addEventListener("click", exportZipNow);
    $("btnHandoverReport").addEventListener("click", () => {
      if (state.currentShipment) window.ReportExporter.openHandoverPreview(state.currentShipment);
    });

    function renderMobileBridgeShareQR() {
      const box = $("mobileBridgeShareBox");
      const qrCanvas = $("mobileBridgeQrCanvas");
      if (!box || !qrCanvas || !window.GDriveSync) return;
      if (!window.GDriveSync.isConfigured()) {
        box.style.display = "none";
        return;
      }
      const shareUrl = window.GDriveSync.buildShareableMobileLink();
      if (!shareUrl) {
        box.style.display = "none";
        return;
      }
      box.style.display = "flex";
      qrCanvas.width = 240;
      qrCanvas.height = 240;
      if (window.QRCodeEngine) {
        window.QRCodeEngine.drawQROnContext(qrCanvas.getContext("2d"), shareUrl, 0, 0, 240, "#0f172a", "#ffffff");
      }
    }

    function openGDriveModal() {
      const cfg = window.GDriveSync.getConfig();
      const folderUrl = `https://drive.google.com/drive/folders/${cfg.folderId || window.GDriveSync.DEFAULT_FOLDER_ID}`;
      const sheetUrl = `https://docs.google.com/spreadsheets/d/${cfg.spreadsheetId || window.GDriveSync.DEFAULT_SPREADSHEET_ID}/edit`;
      $("inpDriveFolderUrl").value = folderUrl;
      $("lnkVerifyDriveFolder").href = folderUrl;
      $("inpGoogleSheetUrl").value = sheetUrl;
      $("lnkVerifyGoogleSheet").href = sheetUrl;
      $("inpAppsScriptUrl").value = cfg.scriptUrl || "";
      $("chkDriveAutoUpload").checked = cfg.autoUpload !== false;
      $("driveTestResultBox").style.display = "none";
      renderMobileBridgeShareQR();
      $("modalGDrive").classList.add("open");
    }

    $("btnDriveSettings").addEventListener("click", openGDriveModal);
    if ($("btnConnectDriveFromBanner")) {
      $("btnConnectDriveFromBanner").addEventListener("click", openGDriveModal);
    }

    if ($("btnCopyMobileBridgeLink")) {
      $("btnCopyMobileBridgeLink").addEventListener("click", async () => {
        const shareUrl = window.GDriveSync.buildShareableMobileLink($("inpAppsScriptUrl").value.trim());
        if (!shareUrl) {
          showToast("Hãy dán và lưu link Cầu Nối trước khi copy link cho điện thoại.", "error");
          return;
        }
        await copyTextToClipboard(shareUrl, "📱 Đã copy Link Mở App Đã Gắn Sẵn Drive+Sheet! Gửi qua Zalo cho điện thoại bấm mở là tự đồng bộ ngay!");
      });
    }

    if ($("btnPullDriveNowFromModal")) {
      $("btnPullDriveNowFromModal").addEventListener("click", async () => {
        $("modalGDrive").classList.remove("open");
        await syncBidirectionalWithDrive({ pushUnsynced: true, pullRemote: true, quiet: false });
      });
    }

    $("inpDriveFolderUrl").addEventListener("input", (e) => {
      const fid = window.GDriveSync.extractFolderId(e.target.value);
      $("lnkVerifyDriveFolder").href = `https://drive.google.com/drive/folders/${fid}`;
    });

    $("inpGoogleSheetUrl").addEventListener("input", (e) => {
      const sid = window.GDriveSync.extractSpreadsheetId(e.target.value);
      $("lnkVerifyGoogleSheet").href = `https://docs.google.com/spreadsheets/d/${sid}/edit`;
    });

    $("chkDriveAutoUpload").addEventListener("change", async (e) => {
      await window.GDriveSync.saveConfig({ autoUpload: e.target.checked });
      refreshDrivePillUI();
    });

    $("btnCopyAppsScript").addEventListener("click", async () => {
      const code = window.GDriveSync.getBridgeSourceCode($("inpDriveFolderUrl").value, $("inpGoogleSheetUrl").value);
      try {
        await navigator.clipboard.writeText(code);
        showToast("📋 Đã copy Mã Cầu Nối Kép (Google Drive + Google Sheet)!", "success");
      } catch (_) {
        const ta = document.createElement("textarea");
        ta.value = code;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        showToast("📋 Đã copy Mã Cầu Nối Kép (Drive + Sheet)!", "success");
      }
    });

    $("btnTestAndSaveDrive").addEventListener("click", async () => {
      const btn = $("btnTestAndSaveDrive");
      const box = $("driveTestResultBox");
      const scriptUrl = $("inpAppsScriptUrl").value.trim();
      const folderInput = $("inpDriveFolderUrl").value.trim();
      const sheetInput = $("inpGoogleSheetUrl").value.trim();
      const autoUpload = $("chkDriveAutoUpload").checked;

      await window.GDriveSync.saveConfig({ folderId: folderInput, spreadsheetId: sheetInput, autoUpload });

      if (!scriptUrl) {
        box.style.display = "block";
        box.style.background = "#fef3c7";
        box.style.color = "#92400e";
        box.textContent = "⚠️ Vui lòng dán đường dẫn Web App (Google Apps Script URL) để bật đồng bộ Drive & Sheet.";
        refreshDrivePillUI();
        return;
      }

      btn.disabled = true;
      btn.textContent = "⏳ Đang kiểm tra...";
      box.style.display = "none";
      try {
        const info = await window.GDriveSync.testConnection(scriptUrl, folderInput, sheetInput);
        await window.GDriveSync.saveConfig({ autoUpload });
        box.style.display = "block";
        box.style.background = "#dcfce7";
        box.style.color = "#166534";
        box.textContent = `✅ Đã kết nối Folder Ảnh Drive "${info.folderName}" & Bảng tính Sheet "${info.sheetTitle || "Xuất Hàng"}"!`;
        refreshDrivePillUI();
        renderMobileBridgeShareQR();
        renderFolderTree();
        playBeep(1040, 120);
        showToast(`☁️ Đã kết nối Drive "${info.folderName}" + Sheet "${info.sheetTitle || "Xuất Hàng"}"`, "success");
        await syncBidirectionalWithDrive({ pushUnsynced: true, pullRemote: true, quiet: false });
      } catch (err) {
        box.style.display = "block";
        box.style.background = "#fee2e2";
        box.style.color = "#991b1b";
        box.textContent = `❌ Lỗi: ${err.message} (Nhớ cập nhật triển khai mới cho Mã Cầu Nối có quyền Google Sheets).`;
        refreshDrivePillUI({ state: "error", text: "Lỗi kết nối" });
      } finally {
        btn.disabled = false;
        btn.textContent = "🔌 Kiểm Tra & Lưu Kết Nối";
      }
    });

    $("btnSyncDriveNow").addEventListener("click", async (e) => {
      if (!window.GDriveSync.isConfigured()) {
        openGDriveModal();
        showToast("Hãy dán link Cầu nối Google Apps Script (1 lần duy nhất) để đồng bộ Ảnh lên Drive & Data vào Sheet!", "info");
        return;
      }
      if (!state.currentShipment) {
        await syncBidirectionalWithDrive({ pushUnsynced: false, pullRemote: true, quiet: false });
        return;
      }

      const hasDirty = (state.currentShipment.items || []).some((it) => !window.StorageDB.isItemSynced(state.currentShipment, it))
        || !window.StorageDB.isOverviewSynced(state.currentShipment);
      // If user manually taps "Lưu Drive+Sheet" when everything looks synced locally, force-verify all items to heal any missing files on Drive!
      const forceAll = Boolean(e.shiftKey) || !hasDirty;
      const btn = $("btnSyncDriveNow");
      const origText = btn.textContent;
      btn.disabled = true;
      try {
        const res = await window.GDriveSync.syncFullShipmentToDrive(
          state.currentShipment,
          (step, total, label) => {
            btn.textContent = `☁️ ${step}/${total}`;
            refreshDrivePillUI({ state: "uploading", text: `${step}/${total} (${label})` });
          },
          "",
          forceAll
        );
        upsertSummaryInList(window.StorageDB.extractSummary(state.currentShipment));
        refreshDrivePillUI({ state: "connected", text: "Đã lưu đủ ✓" });
        renderAll();
        playBeep(1080, 140);
        showToast(
          res.uploadedItemsCount > 0
            ? `🎉 Đã đồng bộ nhanh ${res.uploadedItemsCount} mục mới/thay đổi lên Google Drive!`
            : `✅ Toàn bộ vật tư đã có trên Drive — vừa cập nhật Bảng kê & Biên bản!`,
          "success"
        );
      } catch (err) {
        refreshDrivePillUI({ state: "error", text: "Lỗi mạng - Thử lại" });
        showToast("Lỗi đẩy Google Drive: " + err.message, "error");
      } finally {
        btn.disabled = false;
        btn.textContent = origText;
      }
    });

    // Folder Tree click (supports switching between Vehicle/Crates & empty-state quick create!)
    $("folderTreeContainer").addEventListener("click", async (e) => {
      if (e.target.closest("[data-empty-create]")) {
        $("btnNewShipment").click();
        return;
      }
      if (e.target.closest("[data-empty-pull-drive]")) {
        if (!window.GDriveSync.isConfigured()) {
          openGDriveModal();
          showToast("Hãy kết nối Cầu Nối Drive + Sheet trước để kéo dữ liệu từ điện thoại về!", "info");
        } else {
          await syncBidirectionalWithDrive({ pushUnsynced: true, pullRemote: true, quiet: false });
        }
        return;
      }
      const switchCrateHeader = e.target.closest("[data-switch-crate]");
      if (switchCrateHeader) {
        const targetCrateId = switchCrateHeader.getAttribute("data-switch-crate");
        if (!state.currentShipment || state.currentShipment.id !== targetCrateId) {
          await loadAndSwitchShipment(targetCrateId);
        }
        return;
      }

      const toggleBtn = e.target.closest("[data-toggle-id]");
      if (toggleBtn) {
        e.stopPropagation();
        const tid = toggleBtn.getAttribute("data-toggle-id");
        if (state.expandedIds.has(tid)) state.expandedIds.delete(tid);
        else state.expandedIds.add(tid);
        renderFolderTree();
        return;
      }

      const row = e.target.closest("[data-select-id]");
      if (row) {
        const sid = row.getAttribute("data-select-id");
        state.selectedId = sid;
        state.explicitOverviewClick = (sid === OVERVIEW_ID);
        renderFolderTree();
        renderActiveWorkspace();
        const item = getActiveItem();
        if (item) speakItemAloud(item);
        if (window.innerWidth <= 820) switchMobileTab("center");
      }
    });

    // Search & Scanner
    $("searchInput").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      $("btnClearSearch").style.display = state.searchQuery ? "block" : "none";
      renderFolderTree();
    });

    $("searchInput").addEventListener("keydown", async (e) => {
      if (e.key === "Enter") {
        const q = state.searchQuery.trim();
        if (q) {
          await jumpToItemByScannedCode(q);
          if (isVehicleBarcodeString(q)) {
            state.searchQuery = "";
            $("searchInput").value = "";
            $("btnClearSearch").style.display = "none";
            renderFolderTree();
          }
          if (window.innerWidth <= 820) switchMobileTab("center");
        }
      }
    });

    // Scanned Vehicle Modal table interactions (Zoom photo & Open item folder & Copy Zalo)
    $("scannedVehicleItemsBody").addEventListener("click", (e) => {
      const ship = state.lastScannedShipment || state.currentShipment;
      if (!ship) return;

      const zoomImg = e.target.closest("[data-scan-zoom]");
      if (zoomImg) {
        const itemIdx = parseInt(zoomImg.getAttribute("data-scan-zoom"), 10);
        const item = (ship.items || [])[itemIdx];
        if (item && item.photos && item.photos.length) {
          const safeShip = window.ReportExporter.sanitizeWinName(ship.code, "KIEN");
          const safeCode = window.ReportExporter.sanitizeWinName(item.code, "VT");
          const gallery = item.photos.map((p, i) => ({
            src: p.dataUrl,
            caption: `${ship.vehicle || ship.code} / #${item.folderId} (${item.name}) / anh_${String(i + 1).padStart(2, "0")}.jpg • ${p.capturedAt || ""}`,
            filename: `${safeShip}_${item.folderId}_${safeCode}_anh_${String(i + 1).padStart(2, "0")}.jpg`
          }));
          openLightboxGallery(gallery, 0);
        }
        return;
      }

      const openBtn = e.target.closest("[data-scan-open-item]");
      if (openBtn) {
        const itemId = openBtn.getAttribute("data-scan-open-item");
        state.selectedId = itemId;
        state.expandedIds.add(itemId);
        $("modalScannedVehicle").classList.remove("open");
        renderAll();
        if (window.innerWidth <= 820) switchMobileTab("center");
      }
    });

    $("btnCopyScannedVehicleZalo").addEventListener("click", async () => {
      const ship = state.lastScannedShipment;
      if (ship) {
        const payloads = window.BarcodeEngine.buildVehicleBarcodePayloads(ship, { qrDataStyle: "lines" });
        await copyTextToClipboard(payloads.qrPayload, "📋 Đã copy toàn bộ thông tin Chuyến xe & Danh sách Vật tư để gửi Zalo!");
      } else if (state.lastScannedRawText) {
        await copyTextToClipboard(state.lastScannedRawText, "📋 Đã copy nội dung giải mã từ Mã vạch!");
      }
    });

    $("btnClearSearch").addEventListener("click", () => {
      state.searchQuery = "";
      $("searchInput").value = "";
      $("btnClearSearch").style.display = "none";
      renderFolderTree();
    });

    document.querySelectorAll(".filter-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".filter-tab").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        state.filterMode = tab.getAttribute("data-filter");
        renderFolderTree();
      });
    });

    // Item navigation, Voice & QC
    $("btnPrevItem").addEventListener("click", () => selectAdjacentItem(-1));
    $("btnNextItem").addEventListener("click", () => selectAdjacentItem(1));
    $("btnNextUnphotographed").addEventListener("click", jumpToNextUnphotographed);
    $("btnSpeakCurrentItem").addEventListener("click", () => speakItemAloud(getActiveItem(), true));

    document.querySelectorAll("#qcButtonsWrap .qc-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!checkNotLocked()) return;
        const item = getActiveItem();
        if (!item) return;
        item.status = btn.getAttribute("data-qc");
        item.driveSynced = false;
        persistCurrentShipment();
        renderAll();
      });
    });

    // Camera, Fullscreen HUD, Torch, Scanner, Add+Capture
    $("btnToggleCamera").addEventListener("click", () => {
      if (state.mediaStream) stopCamera();
      else startCamera(state.selectedDeviceId);
    });

    if ($("btnToggleCamFullscreen")) {
      $("btnToggleCamFullscreen").addEventListener("click", () => {
        if (!state.mediaStream) return;
        setCameraFullscreen(!state.camFullscreen);
      });
    }

    // Android hardware Back button closes Fullscreen Camera cleanly instead of leaving the app!
    window.addEventListener("popstate", () => {
      if (state.camFullscreen) {
        state._pushedFsHistory = false;
        stopCamera({ fromPopState: true });
      }
    });

    if ($("btnFsPrevItem")) $("btnFsPrevItem").addEventListener("click", () => selectAdjacentItem(-1));
    if ($("btnFsNextItem")) $("btnFsNextItem").addEventListener("click", () => selectAdjacentItem(1));
    if ($("btnFsQtyMinus")) $("btnFsQtyMinus").addEventListener("click", () => $("btnQtyMinus").click());
    if ($("btnFsQtyPlus")) $("btnFsQtyPlus").addEventListener("click", () => $("btnQtyPlus").click());

    if ($("inpFsItemName")) {
      $("inpFsItemName").addEventListener("input", (e) => {
        if (!checkNotLocked()) return;
        const item = getActiveItem();
        if (!item) return;
        item.name = e.target.value;
        item.driveSynced = false;
        setInputValueSafe("inpItemName", item.name, false);
        $("activeItemTitle").textContent = `${item.code} — ${item.name}`;
        updateLiveTimemarkDetails();
        updateFullscreenCamHud();
        renderBarcodePanel(item);
        renderMobileItemStrip();
        persistCurrentShipment();
      });
    }

    if ($("fsCamThumbBtn")) {
      $("fsCamThumbBtn").addEventListener("click", () => {
        const ship = state.currentShipment;
        if (!ship) return;
        const safeShip = window.ReportExporter.sanitizeWinName(ship.code, "KIEN");
        let gallery = [];
        if (state.selectedId === OVERVIEW_ID) {
          gallery = (ship.overviewPhotos || []).map((p, i) => ({
            src: p.dataUrl,
            caption: `${ship.code} / 0000_TONG_QUAN_KIEN / kien_${String(i + 1).padStart(2, "0")}.jpg • ${p.capturedAt || ""}`,
            filename: `${safeShip}_0000_kien_${String(i + 1).padStart(2, "0")}.jpg`
          }));
        } else {
          const item = getActiveItem();
          if (!item) return;
          const safeCode = window.ReportExporter.sanitizeWinName(item.code || "VT", "VT");
          gallery = (item.photos || []).map((p, i) => ({
            src: p.dataUrl,
            caption: `${ship.code} / #${item.folderId} (${item.name}) / anh_${String(i + 1).padStart(2, "0")}.jpg • ${p.capturedAt || ""}`,
            filename: `${safeShip}_${item.folderId}_${safeCode}_anh_${String(i + 1).padStart(2, "0")}.jpg`
          }));
        }
        if (!gallery.length) {
          showToast("Thư mục này chưa có ảnh nào. Bấm 📸 BẤM CHỤP NGAY để chụp!", "info");
          return;
        }
        openLightboxGallery(gallery, gallery.length - 1);
      });
    }

    $("cameraDeviceSelect").addEventListener("change", (e) => {
      state.selectedDeviceId = e.target.value;
      startCamera(state.selectedDeviceId, true);
    });

    $("btnSwitchFacing").addEventListener("click", () => {
      state.facingMode = state.facingMode === "environment" ? "user" : "environment";
      state.selectedDeviceId = "";
      startCamera("", true);
    });

    $("btnToggleTorch").addEventListener("click", toggleTorch);
    $("btnScanBarcodeCam").addEventListener("click", scanBarcodeFromCamera);
    $("btnCapturePhoto").addEventListener("click", () => captureFromCamera(false));
    $("btnAddAndCapture").addEventListener("click", () => captureFromCamera(true));

    $("cameraVideo").addEventListener("click", () => {
      if (state.mediaStream && !state.scanningBarcode) {
        captureFromCamera(false);
      }
    });

    $("fileNativeCamera").addEventListener("change", async (e) => {
      if ($("modalCamPermission")) $("modalCamPermission").classList.remove("open");
      const picked = extractValidImageFiles(e.target.files);
      e.target.value = "";
      if (picked.length) {
        if (state._pendingNewItemForCam) {
          state._pendingNewItemForCam = false;
          quickAddOneItem(true);
        }
        await handleUploadedFiles(picked);
      }
    });

    if ($("btnRetryWebCam")) {
      $("btnRetryWebCam").addEventListener("click", async () => {
        $("modalCamPermission").classList.remove("open");
        await startCamera(state.selectedDeviceId);
      });
    }

    if ($("inpFallbackScanImg")) {
      $("inpFallbackScanImg").addEventListener("change", async (e) => {
        if ($("modalCamPermission")) $("modalCamPermission").classList.remove("open");
        const f = e.target.files && e.target.files[0];
        e.target.value = "";
        if (!f) return;
        try {
          const img = await loadFileAsImage(f);
          let raw = "";
          if (typeof window.BarcodeDetector !== "undefined") {
            const det = new window.BarcodeDetector();
            const codes = await det.detect(img);
            raw = pickBestDetectedBarcode(codes);
          }
          if (raw) {
            await jumpToItemByScannedCode(raw);
          } else {
            showToast("Không đọc được mã vạch trong ảnh — Hãy chụp rõ nét và gần mã QR/Barcode hơn.", "error");
          }
        } catch (err) {
          showToast("Lỗi đọc ảnh mã vạch: " + err.message, "error");
        }
      });
    }

    $("filePhotoUpload").addEventListener("change", async (e) => {
      const picked = extractValidImageFiles(e.target.files);
      e.target.value = "";
      if (picked.length) await handleUploadedFiles(picked);
    });

    // Multi-Photo Batch Modal Controls
    $("fileBatchAppendInput").addEventListener("change", (e) => {
      const extra = extractValidImageFiles(e.target.files);
      e.target.value = "";
      if (extra.length) {
        appendFilesToBatchModal(extra);
        showToast(`➕ Đã nối thêm ${extra.length} ảnh (Tổng: ${state.batchUploadEntries.length} ảnh)`, "info");
      }
    });

    $("btnBatchToggleAllPreview").addEventListener("click", () => {
      const entries = state.batchUploadEntries || [];
      const allChecked = entries.every((e) => e.checked);
      entries.forEach((e) => { e.checked = !allChecked; });
      refreshBatchPhotosModalUI();
    });

    $("batchPhotoPreviewGrid").addEventListener("click", (e) => {
      const card = e.target.closest("[data-batch-idx]");
      if (!card) return;
      const idx = parseInt(card.getAttribute("data-batch-idx"), 10);
      if (state.batchUploadEntries[idx]) {
        state.batchUploadEntries[idx].checked = !state.batchUploadEntries[idx].checked;
        refreshBatchPhotosModalUI();
      }
    });

    $("btnImportAllToCurrent").addEventListener("click", () => executeBatchPhotoImport("all_to_current"));
    $("btnImportOnePerItem").addEventListener("click", () => executeBatchPhotoImport("one_per_item"));

    // Trigger multi-photo picker from Gallery header & empty state
    $("btnPickMultiFromGallery").addEventListener("click", () => {
      $("filePhotoUpload").click();
    });

    // Drag & Drop multiple photos directly onto Camera Viewport or Photo Gallery Grid
    [$("cameraViewport"), $("photoGalleryGrid")].forEach((zone) => {
      if (!zone) return;
      ["dragenter", "dragover"].forEach((evName) => {
        zone.addEventListener(evName, (e) => {
          e.preventDefault();
          e.stopPropagation();
          zone.classList.add("drag-over-zone");
        });
      });
      ["dragleave", "drop"].forEach((evName) => {
        zone.addEventListener(evName, (e) => {
          e.preventDefault();
          e.stopPropagation();
          zone.classList.remove("drag-over-zone");
        });
      });
      zone.addEventListener("drop", async (e) => {
        const files = extractValidImageFiles(e.dataTransfer && e.dataTransfer.files);
        if (files.length) await handleUploadedFiles(files);
      });
    });

    // Global Ctrl+V Paste Multiple Images directly into workspace (when Global Search isn't open)
    document.addEventListener("paste", async (e) => {
      if ($("modalGlobalSearch").classList.contains("open")) return;
      const tag = (document.activeElement && document.activeElement.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const clipItems = e.clipboardData && e.clipboardData.items;
      if (!clipItems) return;
      const imgFiles = [];
      for (let i = 0; i < clipItems.length; i++) {
        if (clipItems[i].type && clipItems[i].type.startsWith("image/")) {
          const f = clipItems[i].getAsFile();
          if (f) imgFiles.push(f);
        }
      }
      if (imgFiles.length > 0) {
        e.preventDefault();
        if ($("modalBatchPhotos").classList.contains("open")) {
          appendFilesToBatchModal(imgFiles);
          showToast(`📋 Đã dán thêm ${imgFiles.length} ảnh vào danh sách!`, "info");
        } else {
          await handleUploadedFiles(imgFiles);
        }
      }
    });

    function getActivePhotoArrayInfo() {
      const ship = state.currentShipment;
      if (!ship) return null;
      if (state.selectedId === OVERVIEW_ID) {
        ship.overviewPhotos = ship.overviewPhotos || [];
        return { list: ship.overviewPhotos, prefix: "kien", isOverview: true, item: null };
      }
      const item = getActiveItem();
      if (!item) return null;
      item.photos = item.photos || [];
      return { list: item.photos, prefix: "anh", isOverview: false, item };
    }

    // Gallery Multi-Select Controls (Select All / Clear / Batch Rotate / Batch Download / Batch Move / Batch Delete)
    $("btnSelectAllPhotos").addEventListener("click", () => {
      const info = getActivePhotoArrayInfo();
      if (!info || !info.list.length) return;
      if (state.selectedPhotoIndices.size === info.list.length) {
        state.selectedPhotoIndices.clear();
      } else {
        for (let i = 0; i < info.list.length; i++) state.selectedPhotoIndices.add(i);
      }
      renderPhotoGallery(info.list, info.prefix);
    });

    $("btnBatchClearSel").addEventListener("click", () => {
      const info = getActivePhotoArrayInfo();
      state.selectedPhotoIndices.clear();
      if (info) renderPhotoGallery(info.list, info.prefix);
    });

    $("btnBatchRotatePhotos").addEventListener("click", async () => {
      if (!checkNotLocked()) return;
      const info = getActivePhotoArrayInfo();
      if (!info || !state.selectedPhotoIndices.size) return;
      const indices = Array.from(state.selectedPhotoIndices).sort((a, b) => a - b);
      for (const idx of indices) {
        if (info.list[idx]) {
          info.list[idx].dataUrl = await rotatePhoto90(info.list[idx].dataUrl);
        }
      }
      if (info.isOverview) state.currentShipment.overviewDriveSynced = false;
      else info.item.driveSynced = false;
      await persistCurrentShipment(true);
      renderAll();
      showToast(`↻ Đã xoay 90° cùng lúc ${indices.length} ảnh đã chọn!`, "success");
    });

    $("btnBatchDownloadPhotos").addEventListener("click", () => {
      const ship = state.currentShipment;
      const info = getActivePhotoArrayInfo();
      if (!ship || !info || !state.selectedPhotoIndices.size) return;
      const safeShip = window.ReportExporter.sanitizeWinName(ship.code, "KIEN");
      const folderTag = info.isOverview
        ? "0000_TONG_QUAN"
        : `${info.item.folderId}_${window.ReportExporter.sanitizeWinName(info.item.code, "VT")}`;
      const indices = Array.from(state.selectedPhotoIndices).sort((a, b) => a - b);
      indices.forEach((idx, order) => {
        const p = info.list[idx];
        if (!p) return;
        setTimeout(() => {
          const a = document.createElement("a");
          a.href = p.dataUrl;
          a.download = `${safeShip}_${folderTag}_${info.prefix}_${String(idx + 1).padStart(2, "0")}.jpg`;
          a.click();
        }, order * 85);
      });
      showToast(`⬇️ Đang tải xuống ${indices.length} ảnh đã chọn...`, "success");
    });

    $("btnBatchDeletePhotos").addEventListener("click", async () => {
      if (!checkNotLocked()) return;
      const info = getActivePhotoArrayInfo();
      if (!info || !state.selectedPhotoIndices.size) return;
      const count = state.selectedPhotoIndices.size;
      if (!confirm(`🗑️ Xóa cùng lúc ${count} ảnh đã chọn khỏi thư mục này?`)) return;
      const descIndices = Array.from(state.selectedPhotoIndices).sort((a, b) => b - a);
      descIndices.forEach((idx) => {
        if (idx >= 0 && idx < info.list.length) info.list.splice(idx, 1);
      });
      state.selectedPhotoIndices.clear();
      if (info.isOverview) state.currentShipment.overviewDriveSynced = false;
      else info.item.driveSynced = false;
      await persistCurrentShipment(true);
      renderAll();
      showToast(`🗑️ Đã xóa ${count} ảnh đã chọn!`, "info");
    });

    $("btnBatchMovePhotos").addEventListener("click", () => {
      if (!checkNotLocked()) return;
      const ship = state.currentShipment;
      const info = getActivePhotoArrayInfo();
      if (!ship || !info || !state.selectedPhotoIndices.size) return;

      const count = state.selectedPhotoIndices.size;
      const srcName = info.isOverview ? "0000_TONG_QUAN_KIEN" : `#${info.item.folderId} (${info.item.name})`;
      $("movePhotosDesc").innerHTML = `Chuyển <strong>${count} ảnh</strong> đang chọn từ <strong>${escapeHtml(srcName)}</strong> sang thư mục:`;

      const nextFid = getNextAvailableFolderId(ship.items || []);
      let optsHtml = `<option value="__NEW_ITEM__">➕ Tạo mới Vật tư #${escapeHtml(nextFid)} và chuyển ${count} ảnh vào</option>`;
      if (!info.isOverview) {
        optsHtml += `<option value="${OVERVIEW_ID}">📦 0000_TONG_QUAN_KIEN (${(ship.overviewPhotos || []).length} ảnh)</option>`;
      }
      (ship.items || []).forEach((it) => {
        if (!info.isOverview && info.item && it.id === info.item.id) return;
        optsHtml += `<option value="${it.id}">📁 #${escapeHtml(it.folderId)} — ${escapeHtml(it.name)} (${(it.photos || []).length} ảnh)</option>`;
      });

      $("selMoveTargetFolder").innerHTML = optsHtml;
      $("modalMovePhotos").classList.add("open");
    });

    $("btnConfirmMovePhotos").addEventListener("click", async () => {
      if (!checkNotLocked()) return;
      const ship = state.currentShipment;
      const info = getActivePhotoArrayInfo();
      if (!ship || !info || !state.selectedPhotoIndices.size) return;

      const targetVal = $("selMoveTargetFolder").value;
      if (!targetVal) return;

      const ascIndices = Array.from(state.selectedPhotoIndices).sort((a, b) => a - b);
      const movingPhotos = ascIndices.map((idx) => info.list[idx]).filter(Boolean);
      if (!movingPhotos.length) return;

      let destLabel = "";
      if (targetVal === OVERVIEW_ID) {
        ship.overviewPhotos = (ship.overviewPhotos || []).concat(movingPhotos);
        ship.overviewDriveSynced = false;
        state.expandedIds.add(OVERVIEW_ID);
        destLabel = "0000_TONG_QUAN_KIEN";
      } else {
        let destItem = null;
        if (targetVal === "__NEW_ITEM__") {
          ship.items = ship.items || [];
          const fid = getNextAvailableFolderId(ship.items);
          const pref = ship.prefix || "VT";
          destItem = {
            id: `item_${Date.now()}_${fid}_${Math.random().toString(36).slice(2, 6)}`,
            folderId: fid,
            code: `${pref}-${fid}`,
            name: `Vật tư ${fid}`,
            spec: "",
            qty: 1,
            actualQty: 1,
            unit: "cái",
            status: "ok",
            note: "",
            driveSynced: false,
            photos: []
          };
          ship.items.push(destItem);
        } else {
          destItem = (ship.items || []).find((it) => it.id === targetVal);
        }
        if (!destItem) return;
        destItem.photos = (destItem.photos || []).concat(movingPhotos);
        destItem.driveSynced = false;
        if (destItem.status === "pending") {
          const req = Number(destItem.qty) || 0;
          const act = destItem.actualQty !== undefined && destItem.actualQty !== "" ? Number(destItem.actualQty) : req;
          destItem.status = act < req ? "issue" : "ok";
        }
        state.expandedIds.add(destItem.id);
        destLabel = `#${destItem.folderId}`;
      }

      // Remove from source in descending index order
      ascIndices.slice().reverse().forEach((idx) => {
        if (idx >= 0 && idx < info.list.length) info.list.splice(idx, 1);
      });
      if (info.isOverview) ship.overviewDriveSynced = false;
      else if (info.item) info.item.driveSynced = false;

      state.selectedPhotoIndices.clear();
      $("modalMovePhotos").classList.remove("open");
      await persistCurrentShipment(true);
      renderAll();
      showToast(`📁➡️ Đã chuyển ${movingPhotos.length} ảnh sang ${destLabel}!`, "success");
    });

    // Gallery zoom, Multi-Select Checkbox, 90° Rotate & Delete
    $("photoGalleryGrid").addEventListener("click", async (e) => {
      if (e.target.closest("[data-pick-multi]")) {
        $("filePhotoUpload").click();
        return;
      }

      const selBtn = e.target.closest("[data-sel-photo]");
      if (selBtn) {
        e.stopPropagation();
        const info = getActivePhotoArrayInfo();
        if (!info) return;
        const idx = parseInt(selBtn.getAttribute("data-sel-photo"), 10);
        const willSelect = !state.selectedPhotoIndices.has(idx);

        if (e.shiftKey && state.lastClickedPhotoIdx >= 0 && state.lastClickedPhotoIdx < info.list.length) {
          const lo = Math.min(state.lastClickedPhotoIdx, idx);
          const hi = Math.max(state.lastClickedPhotoIdx, idx);
          for (let k = lo; k <= hi; k++) {
            if (willSelect) state.selectedPhotoIndices.add(k);
            else state.selectedPhotoIndices.delete(k);
          }
        } else {
          if (willSelect) state.selectedPhotoIndices.add(idx);
          else state.selectedPhotoIndices.delete(idx);
        }
        state.lastClickedPhotoIdx = idx;
        renderPhotoGallery(info.list, info.prefix);
        return;
      }

      const rotBtn = e.target.closest("[data-rot-photo]");
      if (rotBtn) {
        if (!checkNotLocked()) return;
        const idx = parseInt(rotBtn.getAttribute("data-rot-photo"), 10);
        const list = state.selectedId === OVERVIEW_ID
          ? state.currentShipment.overviewPhotos
          : (getActiveItem() && getActiveItem().photos);
        if (list && list[idx]) {
          list[idx].dataUrl = await rotatePhoto90(list[idx].dataUrl);
          if (state.selectedId === OVERVIEW_ID) state.currentShipment.overviewDriveSynced = false;
          else getActiveItem().driveSynced = false;
          await persistCurrentShipment(true);
          renderAll();
          showToast("↻ Đã xoay ảnh 90°!", "info");
        }
        return;
      }

      const delBtn = e.target.closest("[data-del-photo]");
      if (delBtn) {
        if (!checkNotLocked()) return;
        const idx = parseInt(delBtn.getAttribute("data-del-photo"), 10);
        if (state.selectedId === OVERVIEW_ID) {
          state.currentShipment.overviewPhotos.splice(idx, 1);
          state.currentShipment.overviewDriveSynced = false;
        } else {
          const item = getActiveItem();
          if (item && item.photos) {
            item.photos.splice(idx, 1);
            item.driveSynced = false;
          }
        }
        await persistCurrentShipment(true);
        renderAll();
        return;
      }

      const img = e.target.closest("[data-zoom-idx]");
      if (img && state.currentShipment) {
        const ship = state.currentShipment;
        const safeShip = window.ReportExporter.sanitizeWinName(ship.code, "KIEN");
        const startIdx = parseInt(img.getAttribute("data-zoom-idx"), 10) || 0;
        let gallery = [];
        if (state.selectedId === OVERVIEW_ID) {
          gallery = (ship.overviewPhotos || []).map((p, i) => ({
            src: p.dataUrl,
            caption: `${ship.code} / 0000_TONG_QUAN_KIEN / kien_${String(i + 1).padStart(2, "0")}.jpg • ${p.capturedAt || ""}`,
            filename: `${safeShip}_0000_kien_${String(i + 1).padStart(2, "0")}.jpg`
          }));
        } else {
          const item = getActiveItem();
          const safeCode = window.ReportExporter.sanitizeWinName(item ? item.code : "VT", "VT");
          gallery = ((item && item.photos) || []).map((p, i) => ({
            src: p.dataUrl,
            caption: `${ship.code} / #${item.folderId} (${item.code} - ${item.name}) / anh_${String(i + 1).padStart(2, "0")}.jpg • ${p.capturedAt || ""}${p.capturedBy ? " • NV: " + p.capturedBy : ""}`,
            filename: `${safeShip}_${item.folderId}_${safeCode}_anh_${String(i + 1).padStart(2, "0")}.jpg`
          }));
        }
        openLightboxGallery(gallery, startIdx);
      }
    });

    $("btnLbPrev").addEventListener("click", () => stepLightbox(-1));
    $("btnLbNext").addEventListener("click", () => stepLightbox(1));
    $("btnCloseLightbox").addEventListener("click", () => $("lightbox").classList.remove("open"));
    $("lightbox").addEventListener("click", (e) => {
      if (e.target === $("lightbox")) $("lightbox").classList.remove("open");
    });

    // 1-Tap Quick Note Chips
    $("quickNoteChips").addEventListener("click", (e) => {
      const chip = e.target.closest("[data-note]");
      if (!chip || !checkNotLocked()) return;
      const item = getActiveItem();
      if (!item) return;
      const phrase = chip.getAttribute("data-note");
      const cur = (item.note || "").trim();
      if (!cur) {
        item.note = phrase;
      } else if (!cur.toLowerCase().includes(phrase.toLowerCase())) {
        item.note = `${cur}, ${phrase}`;
      }
      item.driveSynced = false;
      $("inpItemNote").value = item.note;
      persistCurrentShipment();
      renderBarcodePanel(item);
    });

    // Quantity Quick Buttons
    function adjustActualQty(mode) {
      if (!checkNotLocked()) return;
      const item = getActiveItem();
      if (!item) return;
      const cur = (item.actualQty !== undefined && item.actualQty !== "") ? Number(item.actualQty) : (Number(item.qty) || 0);
      if (mode === "match") item.actualQty = Number(item.qty) || 0;
      else item.actualQty = Math.max(0, cur + mode);

      if (Number(item.actualQty) < Number(item.qty)) item.status = "issue";
      else if (item.status === "issue") item.status = "ok";

      item.driveSynced = false;
      persistCurrentShipment();
      renderAll();
    }

    $("btnQtyMinus").addEventListener("click", () => adjustActualQty(-1));
    $("btnQtyPlus").addEventListener("click", () => adjustActualQty(1));
    $("btnQtyMatch").addEventListener("click", () => adjustActualQty("match"));

    // Duplicate & Empty Guard on inpFolderId!
    $("inpFolderId").addEventListener("input", (e) => {
      if (!checkNotLocked()) return;
      const item = getActiveItem();
      if (!item || !state.currentShipment) return;
      const raw = e.target.value.replace(/[<>:"/\\|?*]/g, "").trim();
      if (!raw) {
        $("inpFolderId").classList.add("input-error");
        return;
      }
      const isDup = state.currentShipment.items.some((other) => other.id !== item.id && other.folderId === raw);
      if (isDup) {
        $("inpFolderId").classList.add("input-error");
        $("folderIdWarn").style.display = "inline";
        return; // Do not overwrite item.folderId with a colliding ID!
      }
      $("inpFolderId").classList.remove("input-error");
      $("folderIdWarn").style.display = "none";
      item.folderId = raw;
      item.driveSynced = false;
      persistCurrentShipment();
      renderBarcodePanel(item);
      $("activeFolderBadge").textContent = `#${item.folderId}`;
      renderFolderTree();
    });

    $("inpFolderId").addEventListener("blur", () => {
      const item = getActiveItem();
      if (!item) return;
      $("inpFolderId").value = item.folderId;
      $("inpFolderId").classList.remove("input-error");
      $("folderIdWarn").style.display = "none";
    });

    // Smart 1-Tap Focus Auto-Select for effortless mobile typing (no need to backspace "Vật tư 0001" or "1"!)
    ["inpItemActualQty", "inpItemQty", "inpItemUnit"].forEach((fid) => {
      const el = $(fid);
      if (el) {
        el.addEventListener("focus", () => {
          setTimeout(() => { try { el.select(); } catch (_) {} }, 20);
        });
      }
    });

    ["inpItemName", "inpFsItemName"].forEach((nid) => {
      const el = $(nid);
      if (el) {
        el.addEventListener("focus", () => {
          if (/^Vật tư\s+\d+$/i.test(String(el.value || "").trim())) {
            setTimeout(() => { try { el.select(); } catch (_) {} }, 20);
          }
        });
      }
    });

    // Other Form Inputs
    const formBindings = [
      ["inpItemCode", "code"],
      ["inpItemSpec", "spec"],
      ["inpItemName", "name"],
      ["inpItemQty", "qty"],
      ["inpItemActualQty", "actualQty"],
      ["inpItemUnit", "unit"],
      ["inpItemNote", "note"]
    ];

    let treeRefreshTimer = null;
    formBindings.forEach(([inputId, prop]) => {
      $(inputId).addEventListener("input", (e) => {
        if (!checkNotLocked()) return;
        const item = getActiveItem();
        if (!item) return;
        let val = e.target.value;
        if (prop === "qty" || prop === "actualQty") {
          val = val === "" ? "" : Number(val);
        }
        item[prop] = val;
        item.driveSynced = false;

        if ((prop === "actualQty" || prop === "qty") && item.actualQty !== "") {
          if (Number(item.actualQty) < Number(item.qty)) item.status = "issue";
          else if (item.status === "issue") item.status = "ok";
        }

        persistCurrentShipment();
        renderBarcodePanel(item);

        $("activeItemTitle").textContent = `${item.code} — ${item.name}`;
        const folderName = window.ReportExporter.getItemFolderName(item, state.currentShipment.folderNaming);
        const nextIdx = String((item.photos || []).length + 1).padStart(2, "0");
        $("cameraOverlayTag").textContent = `📁 ${folderName}/anh_${nextIdx}.jpg • SL: ${item.actualQty ?? item.qty} ${item.unit || "cái"}`;
        updateLiveTimemarkDetails();
        updateFullscreenCamHud();

        if (treeRefreshTimer) clearTimeout(treeRefreshTimer);
        treeRefreshTimer = setTimeout(() => {
          renderStats();
          renderFolderTree();
          renderMobileItemStrip();
        }, 180);
      });
    });

    $("btnDeleteItem").addEventListener("click", () => {
      if (!checkNotLocked()) return;
      const ship = state.currentShipment;
      const item = getActiveItem();
      if (!ship || !item) return;
      if (!confirm(`Xóa vật tư #${item.folderId} (${item.name}) khỏi kiện hàng?`)) return;
      const idx = ship.items.findIndex((i) => i.id === item.id);
      ship.items.splice(idx, 1);
      const next = ship.items[Math.min(idx, ship.items.length - 1)];
      state.selectedId = next ? next.id : OVERVIEW_ID;
      persistCurrentShipment(true);
      renderAll();
    });

    // Barcode Config (1 Unified Master Barcode per Vehicle)
    function onBarcodeConfigChange() {
      if (!state.currentShipment) return;
      state.currentShipment.labelDesign = {
        barcodeType: $("selBarcodeType").value,
        payloadFormat: $("selPayloadFormat").value,
        qrDataStyle: $("selQrStyle").value,
        showInfoText: $("chkShowInfoText").checked
      };
      persistCurrentShipment();
      renderBarcodePanel(getActiveItem());
      renderFolderTree();
    }

    $("selBarcodeType").addEventListener("change", onBarcodeConfigChange);
    $("selPayloadFormat").addEventListener("change", onBarcodeConfigChange);
    $("selQrStyle").addEventListener("change", onBarcodeConfigChange);
    $("chkShowInfoText").addEventListener("change", onBarcodeConfigChange);

    $("btnDownloadBarcode").addEventListener("click", () => {
      if (!state.currentShipment) {
        showToast("Hãy tạo hoặc chọn chuyến xe trước khi tải mã vạch!", "info");
        return;
      }
      const canvas = $("barcodePreviewCanvas");
      const url = canvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = url;
      a.download = window.BarcodeEngine.getVehicleBarcodeFilename(state.currentShipment);
      a.click();
    });

    // Global Keyboard Shortcuts
    document.addEventListener("keydown", (e) => {
      if ($("lightbox").classList.contains("open")) {
        if (e.key === "Escape") {
          $("lightbox").classList.remove("open");
          return;
        }
        if (e.key === "ArrowRight") {
          e.preventDefault();
          stepLightbox(1);
          return;
        }
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          stepLightbox(-1);
          return;
        }
      }

      if ((e.ctrlKey && e.key.toLowerCase() === "k") || e.key === "F4") {
        e.preventDefault();
        openGlobalSearchModal("");
        return;
      }

      if (e.key === "Escape") {
        const anyModalOpen = document.querySelector(".modal-backdrop.open");
        if (anyModalOpen) {
          $("modalShipment").classList.remove("open");
          $("modalImport").classList.remove("open");
          $("modalGDrive").classList.remove("open");
          $("modalCrateManager").classList.remove("open");
          $("modalQuickTable").classList.remove("open");
          $("modalMoveItem").classList.remove("open");
          $("modalMovePhotos").classList.remove("open");
          $("modalScannedVehicle").classList.remove("open");
          if ($("modalCamPermission")) $("modalCamPermission").classList.remove("open");
          if ($("modalBatchPhotos").classList.contains("open")) closeBatchPhotosModal();
          $("modalGlobalSearch").classList.remove("open");
          return;
        }
        if (state.camFullscreen) {
          stopCamera();
          return;
        }
        return;
      }
      if (e.key === "F2") {
        e.preventDefault();
        if (window.innerWidth <= 820) switchMobileTab("left");
        $("searchInput").focus();
        $("searchInput").select();
        return;
      }
      if (e.key === "F3") {
        e.preventDefault();
        jumpToNextUnphotographed();
        return;
      }
      if (e.key === "Insert") {
        e.preventDefault();
        quickAddOneItem(false);
        return;
      }
      if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        selectAdjacentItem(1);
        return;
      }
      if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        selectAdjacentItem(-1);
        return;
      }

      const tag = (document.activeElement && document.activeElement.tagName) || "";
      const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if (!isTyping && e.code === "Space") {
        const anyModalOpen = document.querySelector(".modal-backdrop.open");
        if (anyModalOpen) return;
        e.preventDefault();
        captureFromCamera(Boolean(e.shiftKey));
      }
    });
  }

  // ======================= BOOTSTRAP =======================

  async function init() {
    bindEvents();
    try {
      state.operatorName = (await window.StorageDB.getSetting("operatorName", "")) || "";
      $("inpActiveOperator").value = state.operatorName;

      state.timemarkLoc = (await window.StorageDB.getSetting("timemarkLoc", "Kho Xuất Hàng")) || "Kho Xuất Hàng";
      $("inpTimemarkLoc").value = state.timemarkLoc;

      updateLiveTimemarkClock();
      setInterval(updateLiveTimemarkClock, 1000);

      if (window.GDriveSync) {
        await window.GDriveSync.loadConfig();
        window.GDriveSync.onStatusChange((st) => refreshDrivePillUI(st));
        window.GDriveSync.onItemSynced((shipId) => {
          if (state.currentShipment && state.currentShipment.id === shipId) {
            upsertSummaryInList(window.StorageDB.extractSummary(state.currentShipment));
            renderFolderTree();
          }
        });
        refreshDrivePillUI();
      }

      // One-time wipe of all sample/demo data so user starts with a 100% clean slate for field testing!
      const wipedFlag = await window.StorageDB.getSetting("wipedAllSampleData_v1", false);
      if (!wipedFlag) {
        await window.StorageDB.clearAllShipments();
        await window.StorageDB.setSetting("lastShipmentId", null);
        await window.StorageDB.setSetting("wipedAllSampleData_v1", true);
      }

      const summaries = await window.StorageDB.getAllShipmentSummaries();
      if (summaries && summaries.length > 0) {
        state.summaries = summaries;
        const lastId = await window.StorageDB.getSetting("lastShipmentId", null);
        const targetId = summaries.some((s) => s.id === lastId) ? lastId : summaries[0].id;
        await loadAndSwitchShipment(targetId);
      } else {
        state.summaries = [];
        state.currentShipment = null;
        state.selectedId = null;
        renderAll();
      }

      // Auto-sync across devices when Bridge is configured (or just connected via QR / ?bridge=... link!)
      if (window.GDriveSync && window.GDriveSync.isConfigured()) {
        const fromQr = window.GDriveSync.consumeJustConnectedViaUrl();
        if (fromQr) {
          showToast("☁️ Thiết bị đã tự động gắn Cầu Nối Drive + Sheet! Đang đồng bộ các chuyến xe...", "success");
          await syncBidirectionalWithDrive({ pushUnsynced: true, pullRemote: true, quiet: false });
        } else {
          syncBidirectionalWithDrive({ pushUnsynced: true, pullRemote: true, quiet: true });
        }
      }
    } catch (err) {
      console.error(err);
      showToast("Khởi tạo bộ nhớ lỗi: " + err.message, "error");
    }
  }

  window.addEventListener("DOMContentLoaded", init);
})();
