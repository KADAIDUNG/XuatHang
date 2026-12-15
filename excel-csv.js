/**
 * Offline-First Excel (.xlsx) & CSV / Clipboard Importer + Sample Generator
 * Reads .xlsx natively via DecompressionStream + XML parser (works 100% offline!)
 * Also supports .csv, .tsv, and direct Copy-Paste from Microsoft Excel / Google Sheets
 */

(function () {
  function detectDelimiter(firstLine) {
    const counts = {
      "\t": (firstLine.match(/\t/g) || []).length,
      ";": (firstLine.match(/;/g) || []).length,
      ",": (firstLine.match(/,/g) || []).length
    };
    if (counts["\t"] >= counts[";"] && counts["\t"] >= counts[","] && counts["\t"] > 0) return "\t";
    if (counts[";"] > counts[","]) return ";";
    return ",";
  }

  function parseDelimitedText(rawText) {
    const text = String(rawText || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const lines = text.split("\n").filter((l) => l.trim().length > 0);
    if (!lines.length) return [];

    const delim = detectDelimiter(lines[0]);
    const rows = [];

    for (const line of lines) {
      const cells = [];
      let cur = "";
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (ch === delim && !inQuotes) {
          cells.push(cur.trim());
          cur = "";
        } else {
          cur += ch;
        }
      }
      cells.push(cur.trim());
      rows.push(cells);
    }
    return rows;
  }

  /**
   * Minimal native .xlsx reader using browser's built-in DecompressionStream('deflate-raw')
   * Zero external dependencies, works completely offline!
   */
  async function parseXlsxBuffer(arrayBuffer) {
    // If SheetJS happens to be loaded via CDN, use it first
    if (window.XLSX) {
      const wb = window.XLSX.read(arrayBuffer, { type: "array" });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      return window.XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: "" });
    }

    const entries = await unzipEntries(new Uint8Array(arrayBuffer));
    const decoder = new TextDecoder("utf-8");

    // 1. Parse sharedStrings.xml if present
    const sharedStrings = [];
    if (entries["xl/sharedStrings.xml"]) {
      const xmlStr = decoder.decode(entries["xl/sharedStrings.xml"]);
      const doc = new DOMParser().parseFromString(xmlStr, "application/xml");
      const siNodes = doc.getElementsByTagName("si");
      for (let i = 0; i < siNodes.length; i++) {
        const tNodes = siNodes[i].getElementsByTagName("t");
        let combined = "";
        for (let j = 0; j < tNodes.length; j++) {
          combined += tNodes[j].textContent || "";
        }
        sharedStrings.push(combined);
      }
    }

    // 2. Find first worksheet
    const sheetKey = Object.keys(entries)
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort()[0];
    if (!sheetKey) {
      throw new Error("Không tìm thấy sheet dữ liệu trong file .xlsx");
    }

    const sheetXml = decoder.decode(entries[sheetKey]);
    const doc = new DOMParser().parseFromString(sheetXml, "application/xml");
    const rowNodes = doc.getElementsByTagName("row");
    const rows = [];

    for (let r = 0; r < rowNodes.length; r++) {
      const cellNodes = rowNodes[r].getElementsByTagName("c");
      const rowArr = [];
      for (let c = 0; c < cellNodes.length; c++) {
        const cell = cellNodes[c];
        const ref = cell.getAttribute("r") || "";
        const colLetters = ref.replace(/[0-9]/g, "");
        const colIdx = colLetters ? colLettersToIndex(colLetters) : c;
        const type = cell.getAttribute("t");

        let val = "";
        if (type === "inlineStr") {
          const tNode = cell.getElementsByTagName("t")[0];
          val = tNode ? tNode.textContent : "";
        } else {
          const vNode = cell.getElementsByTagName("v")[0];
          const rawV = vNode ? vNode.textContent : "";
          if (type === "s") {
            const idx = parseInt(rawV, 10);
            val = sharedStrings[idx] !== undefined ? sharedStrings[idx] : rawV;
          } else {
            val = rawV;
          }
        }
        while (rowArr.length <= colIdx) rowArr.push("");
        rowArr[colIdx] = String(val || "").trim();
      }
      if (rowArr.some((cell) => cell !== "")) {
        rows.push(rowArr);
      }
    }
    return rows;
  }

  function colLettersToIndex(letters) {
    let idx = 0;
    for (let i = 0; i < letters.length; i++) {
      idx = idx * 26 + (letters.toUpperCase().charCodeAt(i) - 64);
    }
    return Math.max(0, idx - 1);
  }

  async function unzipEntries(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // Locate End of Central Directory (EOCD)
    let eocdOffset = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) throw new Error("File không đúng định dạng Excel (.xlsx)");

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    const decoder = new TextDecoder("utf-8");
    const result = {};

    let ptr = cdOffset;
    for (let i = 0; i < totalEntries; i++) {
      if (view.getUint32(ptr, true) !== 0x02014b50) break;
      const method = view.getUint16(ptr + 10, true);
      const compSize = view.getUint32(ptr + 20, true);
      const nameLen = view.getUint16(ptr + 28, true);
      const extraLen = view.getUint16(ptr + 30, true);
      const commentLen = view.getUint16(ptr + 32, true);
      const localHeaderOffset = view.getUint32(ptr + 42, true);

      const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
      ptr += 46 + nameLen + extraLen + commentLen;

      if (name.startsWith("xl/sharedStrings.xml") || name.startsWith("xl/worksheets/")) {
        const lNameLen = view.getUint16(localHeaderOffset + 26, true);
        const lExtraLen = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
        const compData = bytes.subarray(dataStart, dataStart + compSize);

        if (method === 0) {
          result[name] = compData;
        } else if (method === 8 && typeof DecompressionStream !== "undefined") {
          const ds = new DecompressionStream("deflate-raw");
          const writer = ds.writable.getWriter();
          writer.write(compData);
          writer.close();
          const buf = await new Response(ds.readable).arrayBuffer();
          result[name] = new Uint8Array(buf);
        }
      }
    }
    return result;
  }

  /**
   * Convert 2D rows array into normalized item objects
   * Also detects optional "Kiện / Crate / Package / Box" column for multi-shipment splitting!
   */
  function parseRowsWithCrateDetection(rows, prefix = "VT", startIndex = 1) {
    if (!rows || !rows.length) return { hasCrateColumn: false, items: [], cratesMap: {} };

    const first = rows[0].map((c) =>
      String(c || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .trim()
    );

    const headerKeywords = ["kien", "package", "crate", "box", "thung", "ma", "code", "ten", "name", "vat tu", "item", "so luong", "sl", "qty", "don vi", "dvt", "quy cach", "spec", "stt"];
    const isHeader = first.some((cell) => headerKeywords.some((kw) => cell === kw || cell.includes(kw)));

    let colMap = { crate: -1, stt: -1, code: 0, name: 1, spec: 2, qty: 3, unit: 4, note: 5 };

    if (isHeader) {
      colMap = { crate: -1, stt: -1, code: -1, name: -1, spec: -1, qty: -1, unit: -1, note: -1 };
      first.forEach((h, idx) => {
        if (colMap.crate < 0 && (h === "kien" || h.includes("ma kien") || h.includes("so kien") || h.includes("ten kien") || h === "box" || h === "crate" || h === "package" || h.includes("thung"))) colMap.crate = idx;
        else if (colMap.stt < 0 && (h === "stt" || h === "no" || h === "folder" || h.includes("thu muc"))) colMap.stt = idx;
        else if (colMap.code < 0 && (h.includes("ma") || h.includes("code") || h.includes("barcode") || h.includes("sku"))) colMap.code = idx;
        else if (colMap.name < 0 && (h.includes("ten") || h.includes("name") || h.includes("vat tu") || h.includes("mo ta"))) colMap.name = idx;
        else if (colMap.spec < 0 && (h.includes("quy cach") || h.includes("spec") || h.includes("model") || h.includes("serial") || h.includes("lo"))) colMap.spec = idx;
        else if (colMap.qty < 0 && (h === "sl" || h.includes("so luong") || h.includes("qty") || h.includes("yeu cau"))) colMap.qty = idx;
        else if (colMap.unit < 0 && (h.includes("dvt") || h.includes("don vi") || h.includes("unit"))) colMap.unit = idx;
        else if (colMap.note < 0 && (h.includes("ghi chu") || h.includes("note") || h.includes("remark"))) colMap.note = idx;
      });

      if (colMap.code < 0 && colMap.name < 0) {
        const freeCols = first.map((_, idx) => idx).filter((idx) => idx !== colMap.crate && idx !== colMap.stt);
        colMap.code = freeCols[0] !== undefined ? freeCols[0] : 0;
        colMap.name = freeCols[1] !== undefined ? freeCols[1] : colMap.code;
      }
    } else if (rows[0].length === 2) {
      colMap = { crate: -1, stt: -1, code: 0, name: 1, spec: -1, qty: -1, unit: -1, note: -1 };
    } else if (rows[0].length === 3) {
      colMap = { crate: -1, stt: -1, code: 0, name: 1, spec: -1, qty: 2, unit: -1, note: -1 };
    } else if (rows[0].length === 4) {
      colMap = { crate: -1, stt: -1, code: 0, name: 1, spec: -1, qty: 2, unit: 3, note: -1 };
    }

    const dataRows = isHeader ? rows.slice(1) : rows;
    const items = [];
    const cratesMap = {}; // crateCode -> items[]
    const crateCounters = {};

    dataRows.forEach((r) => {
      if (!r || r.every((c) => !String(c || "").trim())) return;

      const crateCode = colMap.crate >= 0 ? String(r[colMap.crate] || "").trim() : "";
      let num;
      if (crateCode) {
        crateCounters[crateCode] = (crateCounters[crateCode] || 0) + 1;
        num = crateCounters[crateCode];
      } else {
        num = startIndex + items.length;
      }

      const folderId = String(num).padStart(4, "0");
      const rawCode = colMap.code >= 0 ? String(r[colMap.code] || "").trim() : "";
      const rawName = colMap.name >= 0 ? String(r[colMap.name] || "").trim() : "";
      const rawSpec = colMap.spec >= 0 ? String(r[colMap.spec] || "").trim() : "";
      const rawQty = colMap.qty >= 0 ? parseFloat(String(r[colMap.qty] || "1").replace(",", ".")) : 1;
      const rawUnit = colMap.unit >= 0 ? String(r[colMap.unit] || "").trim() : "cái";
      const rawNote = colMap.note >= 0 ? String(r[colMap.note] || "").trim() : "";

      const qty = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 1;
      const code = rawCode || `${prefix || "VT"}-${folderId}`;
      const name = rawName || `Vật tư ${folderId}`;

      const itemObj = {
        id: `item_${Date.now()}_${num}_${Math.random().toString(36).slice(2, 7)}`,
        folderId,
        code,
        name,
        spec: rawSpec,
        qty,
        actualQty: qty,
        unit: rawUnit || "cái",
        status: "pending",
        note: rawNote,
        photos: []
      };

      items.push(itemObj);
      if (crateCode) {
        if (!cratesMap[crateCode]) cratesMap[crateCode] = [];
        cratesMap[crateCode].push(itemObj);
      }
    });

    const crateKeys = Object.keys(cratesMap);
    return {
      hasCrateColumn: colMap.crate >= 0 && crateKeys.length > 0,
      items,
      cratesMap
    };
  }

  function rowsToItems(rows, prefix = "VT", startIndex = 1) {
    return parseRowsWithCrateDetection(rows, prefix, startIndex).items;
  }

  async function parseFileDetailed(file, prefix = "VT", startIndex = 1) {
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    let rows;
    if (ext === "xlsx" || ext === "xls") {
      const buf = await file.arrayBuffer();
      rows = await parseXlsxBuffer(buf);
    } else {
      const text = await file.text();
      rows = parseDelimitedText(text);
    }
    return parseRowsWithCrateDetection(rows, prefix, startIndex);
  }

  async function parseFile(file, prefix = "VT", startIndex = 1) {
    const res = await parseFileDetailed(file, prefix, startIndex);
    return res.items;
  }

  function parsePastedDetailed(text, prefix = "VT", startIndex = 1) {
    const rows = parseDelimitedText(text);
    return parseRowsWithCrateDetection(rows, prefix, startIndex);
  }

  function parsePastedText(text, prefix = "VT", startIndex = 1) {
    return parsePastedDetailed(text, prefix, startIndex).items;
  }

  function generateSampleMultiCrateCSV() {
    const sample = [
      ["Mã kiện", "Mã vật tư", "Tên vật tư", "Quy cách / Serial", "Số lượng", "ĐVT", "Ghi chú"],
      ["KIEN-001", "VT-BL-M10", "Bu lông lục giác inox 304", "M10x40mm", "50", "con", "Đóng túi zip"],
      ["KIEN-001", "VT-DO-M10", "Đai ốc inox 304", "M10 DIN934", "50", "con", "Kèm vòng đệm"],
      ["KIEN-001", "VT-CB-24V", "Cảm biến tiệm cận Omron", "E2E-X5ME1 24VDC", "4", "cái", "Kiểm tem"],
      ["KIEN-002", "VT-AT-32A", "Aptomat 3 pha Schneider", "EZ9F34332 32A", "6", "cái", "Nguyên hộp"],
      ["KIEN-002", "VT-DC-750W", "Động cơ Servo Mitsubishi", "HG-KR73J 750W", "2", "bộ", "Chụp số Serial"],
      ["KIEN-003", "VT-BT-5KW", "Biến tần Yaskawa", "V1000 5.5kW", "1", "bộ", "Kiện gỗ riêng"]
    ];
    const csvContent = "\uFEFF" + sample.map((row) =>
      row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")
    ).join("\r\n");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Mau_Nhieu_Kien_Hang_Xuat_Kho.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function generateSampleCSV() {
    const sample = [
      ["STT", "Mã vật tư", "Tên vật tư", "Quy cách / Serial", "Số lượng", "ĐVT", "Ghi chú"],
      ["0001", "VT-BL-M10", "Bu lông lục giác inox 304", "M10x40mm", "50", "con", "Đóng túi zip"],
      ["0002", "VT-DO-M10", "Đai ốc inox 304", "M10 DIN934", "50", "con", "Kèm vòng đệm"],
      ["0003", "VT-CB-24V", "Cảm biến tiệm cận Omron", "E2E-X5ME1 24VDC", "4", "cái", "Kiểm tem bảo hành"],
      ["0004", "VT-AT-32A", "Aptomat 3 pha Schneider", "EZ9F34332 32A", "2", "cái", "Nguyên hộp"],
      ["0005", "VT-DC-750W", "Động cơ Servo Mitsubishi", "HG-KR73J 750W", "1", "bộ", "Chụp rõ số Serial"]
    ];
    const csvContent = "\uFEFF" + sample.map((row) =>
      row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")
    ).join("\r\n");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Mau_Danh_Sach_Vat_Tu_Xuat_Hang.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  window.ExcelCSV = {
    parseFile,
    parseFileDetailed,
    parsePastedText,
    parsePastedDetailed,
    generateSampleCSV,
    generateSampleMultiCrateCSV
  };
})();
