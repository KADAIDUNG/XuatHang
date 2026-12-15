/**
 * Lightweight Pure-JS ZIP Archive Builder (Store method, UTF-8 filenames)
 * 100% Offline Capable - Zero dependencies
 */

(function () {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    crcTable[n] = c >>> 0;
  }

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function dosDateTime(date) {
    const d = date || new Date();
    const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
    const day = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
    return { time, day };
  }

  class ZipBuilder {
    constructor() {
      this.files = [];
      this.encoder = new TextEncoder();
    }

    addText(path, text) {
      const data = this.encoder.encode(text);
      this.addBytes(path, data);
    }

    async addBlob(path, blob) {
      const buf = await blob.arrayBuffer();
      this.addBytes(path, new Uint8Array(buf));
    }

    addBytes(path, uint8Array) {
      const normalizedPath = path.replace(/^\/+/, "").replace(/\\/g, "/");
      this.files.push({
        name: this.encoder.encode(normalizedPath),
        data: uint8Array,
        crc: crc32(uint8Array),
        date: new Date()
      });
    }

    buildBlob() {
      const parts = [];
      const centralDir = [];
      let offset = 0;

      for (const file of this.files) {
        const { time, day } = dosDateTime(file.date);
        const nameLen = file.name.length;
        const dataLen = file.data.length;

        // Local file header (30 bytes + name)
        const localHeader = new ArrayBuffer(30);
        const lv = new DataView(localHeader);
        lv.setUint32(0, 0x04034b50, true); // Local header signature
        lv.setUint16(4, 20, true);         // Version needed
        lv.setUint16(6, 0x0800, true);     // UTF-8 flag
        lv.setUint16(8, 0, true);          // Compression: Store (0)
        lv.setUint16(10, time, true);
        lv.setUint16(12, day, true);
        lv.setUint32(14, file.crc, true);
        lv.setUint32(18, dataLen, true);
        lv.setUint32(22, dataLen, true);
        lv.setUint16(26, nameLen, true);
        lv.setUint16(28, 0, true);

        parts.push(new Uint8Array(localHeader), file.name, file.data);

        // Central directory header (46 bytes + name)
        const cdHeader = new ArrayBuffer(46);
        const cv = new DataView(cdHeader);
        cv.setUint32(0, 0x02014b50, true); // Central dir signature
        cv.setUint16(4, 20, true);         // Version made by
        cv.setUint16(6, 20, true);         // Version needed
        cv.setUint16(8, 0x0800, true);     // UTF-8 flag
        cv.setUint16(10, 0, true);         // Store
        cv.setUint16(12, time, true);
        cv.setUint16(14, day, true);
        cv.setUint32(16, file.crc, true);
        cv.setUint32(20, dataLen, true);
        cv.setUint32(24, dataLen, true);
        cv.setUint16(28, nameLen, true);
        cv.setUint16(30, 0, true);
        cv.setUint16(32, 0, true);
        cv.setUint16(34, 0, true);
        cv.setUint16(36, 0, true);
        cv.setUint32(38, 0, true);
        cv.setUint32(42, offset, true);

        centralDir.push(new Uint8Array(cdHeader), file.name);
        offset += 30 + nameLen + dataLen;
      }

      let cdSize = 0;
      for (const chunk of centralDir) {
        parts.push(chunk);
        cdSize += chunk.length;
      }

      // End of central directory record (22 bytes)
      const eocd = new ArrayBuffer(22);
      const ev = new DataView(eocd);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(4, 0, true);
      ev.setUint16(6, 0, true);
      ev.setUint16(8, this.files.length, true);
      ev.setUint16(10, this.files.length, true);
      ev.setUint32(12, cdSize, true);
      ev.setUint32(16, offset, true);
      ev.setUint16(20, 0, true);
      parts.push(new Uint8Array(eocd));

      return new Blob(parts, { type: "application/zip" });
    }
  }

  window.ZipBuilder = ZipBuilder;
})();
