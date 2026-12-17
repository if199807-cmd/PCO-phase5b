/* 客户看板 · PDF / ZIP 导出工具（board-pdf.js）
   ────────────────────────────────────────────────────────────
   零第三方依赖、零 CDN：Canvas 2D → JPEG → 自写 assemblePDF；
   store-only ZIP（CRC32 + 本地头 + 中央目录 + EOCD）。file:// 可直接用。
   PDF 为位图不可检索、ZIP 无压缩体积偏大——架构设计 Q7 已确认取舍。 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.SIMAX_BOARD_PDF = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  /* ─────────── CRC32（IEEE 802.3 / ZIP 标准） ─────────── */
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  /** 已知向量："123456789" → 0xCBF43926。 */
  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    var b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    for (var i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /* ─────────── UTF-8 编码（不依赖 TextEncoder） ─────────── */
  function utf8Bytes(str) {
    var s = String(str === null || str === undefined ? '' : str);
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var cp = s.charCodeAt(i);
      if (cp < 0x80) out.push(cp);
      else if (cp < 0x800) {
        out.push(0xC0 | (cp >> 6), 0x80 | (cp & 0x3F));
      } else if (cp >= 0xD800 && cp <= 0xDBFF && i + 1 < s.length) {
        var lo = s.charCodeAt(++i);
        var code = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
        out.push(0xF0 | (code >> 18), 0x80 | ((code >> 12) & 0x3F),
          0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
      } else {
        out.push(0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
      }
    }
    return new Uint8Array(out);
  }

  function concat(parts) {
    var len = 0, i;
    for (i = 0; i < parts.length; i++) len += parts[i].length;
    var out = new Uint8Array(len), off = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], off); off += parts[i].length; }
    return out;
  }

  function dosStamp() {
    var d = new Date();
    var year = Math.min(2107, Math.max(1980, d.getFullYear()));
    return {
      time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
      date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
    };
  }

  /**
   * store-only ZIP。entries: [{path:string, bytes:Uint8Array}]。
   * 文件名按 UTF-8 编码并置通用位 11，中文路径在主流解压工具可用。
   */
  function createZip(entries) {
    var list = Array.isArray(entries) ? entries : [];
    var locals = [], centrals = [], offset = 0;
    var stamp = dosStamp();
    list.forEach(function (e) {
      var name = utf8Bytes((e && (e.path || e.name)) || '未命名');
      var bytes = (e && e.bytes instanceof Uint8Array) ? e.bytes : new Uint8Array((e && e.bytes) || []);
      var crc = crc32(bytes);

      var lh = new Uint8Array(30 + name.length);
      var lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);                 /* 0 = store */
      lv.setUint16(10, stamp.time, true);
      lv.setUint16(12, stamp.date, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, bytes.length, true);
      lv.setUint32(22, bytes.length, true);
      lv.setUint16(26, name.length, true);
      lv.setUint16(28, 0, true);
      lh.set(name, 30);
      locals.push(lh, bytes);

      var ch = new Uint8Array(46 + name.length);
      var cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, stamp.time, true);
      cv.setUint16(14, stamp.date, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, bytes.length, true);
      cv.setUint32(24, bytes.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      ch.set(name, 46);
      centrals.push(ch);

      offset += lh.length + bytes.length;
    });

    var cdSize = 0;
    centrals.forEach(function (c) { cdSize += c.length; });
    var eocd = new Uint8Array(22);
    var ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, list.length, true);
    ev.setUint16(10, list.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    return concat(locals.concat(centrals, [eocd]));
  }

  /* ─────────── PDF（从报告模块摘出，逻辑不变） ─────────── */
  function assemblePDF(imgs, pw, ph) {
    var parts = [], pos = 0;
    function add(u8) { parts.push(u8); pos += u8.length; }
    function addS(s) {
      var b = new Uint8Array(s.length);
      for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
      add(b);
    }
    var images = imgs || [], N = images.length, offs = [];
    addS('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    offs[1] = pos;
    addS('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    offs[2] = pos;
    var kids = images.map(function (_, i) { return (3 + i * 3) + ' 0 R'; }).join(' ');
    addS('2 0 obj\n<< /Type /Pages /Kids [' + kids + '] /Count ' + N + ' >>\nendobj\n');
    images.forEach(function (im, i) {
      var pn = 3 + i * 3, cn = 4 + i * 3, ino = 5 + i * 3;
      offs[pn] = pos;
      addS(pn + ' 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pw.toFixed(2) + ' ' +
        ph.toFixed(2) + '] /Resources << /XObject << /Im0 ' + ino + ' 0 R >> >> /Contents ' + cn +
        ' 0 R >>\nendobj\n');
      var cs = 'q\n' + pw.toFixed(2) + ' 0 0 ' + ph.toFixed(2) + ' 0 0 cm\n/Im0 Do\nQ\n';
      offs[cn] = pos;
      addS(cn + ' 0 obj\n<< /Length ' + cs.length + ' >>\nstream\n' + cs + 'endstream\nendobj\n');
      offs[ino] = pos;
      addS(ino + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + im.w + ' /Height ' + im.h +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + im.data.length +
        ' >>\nstream\n');
      add(im.data);
      addS('\nendstream\nendobj\n');
    });
    var xref = pos, total = 2 + N * 3;
    addS('xref\n0 ' + (total + 1) + '\n0000000000 65535 f \n');
    for (var n = 1; n <= total; n++) {
      addS(String(offs[n]).padStart(10, '0') + ' 00000 n \n');
    }
    addS('trailer\n<< /Size ' + (total + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF');
    return concat(parts);
  }

  /* ─────────── Canvas 绘制 ─────────── */
  var PW = 794, PH = 1123, LINES_PER_PAGE = 48;

  function linesOf(item) {
    var lines = [];
    var p = item && item.payload ? item.payload : {};
    var title = (item && item.fileName) || '客户看板资料';
    lines.push(title);
    lines.push('项目：' + ((item && item.projectName) || '—'));
    lines.push('周期：' + (((item && item.period) || {}).label || '全部'));
    lines.push('资料生成时间：' + new Date().toLocaleString('zh-CN', { hour12: false }));
    lines.push('————————————————————————');
    Object.keys(p).forEach(function (k) {
      if (k === 'raw' || k === 'photos' || k === 'img') return;
      var v = p[k];
      if (v === null || v === undefined || v === '') return;
      if (typeof v === 'object') {
        lines.push(k + '：' + JSON.stringify(v).slice(0, 200));
      } else {
        lines.push(k + '：' + String(v));
      }
    });
    if (Array.isArray(p.points)) {
      lines.push('—— 点位清单 ——');
      p.points.forEach(function (pt, i) {
        lines.push('#' + (i + 1) + ' ' + [pt.code, pt.name, pt.area, pt.loc].filter(Boolean).join(' / '));
      });
    }
    lines.push('————————————————————————');
    lines.push('本资料由客户看板只读导出，不修改上游业务数据。');
    return lines;
  }

  /** 绘制单页 Canvas → {w,h,data:JPEG Uint8Array}。 */
  function drawPage(lines, pageIndex, totalPages, header) {
    var canvas = document.createElement('canvas');
    canvas.width = PW; canvas.height = PH;
    var ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 不可用');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, PW, PH);
    window.SimaxPDF.drawLogo(ctx, PW);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText(header || '客户看板资料', 40, 86);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px sans-serif';
    ctx.fillText('第 ' + (pageIndex + 1) + ' / ' + totalPages + ' 页', 40, 109);
    ctx.fillStyle = '#1e293b';
    ctx.font = '16px sans-serif';
    lines.forEach(function (line, i) {
      var text = String(line);
      if (text.length > 52) text = text.slice(0, 52) + '…';
      ctx.fillText(text, 40, 144 + i * 20);
    });
    var url = canvas.toDataURL('image/jpeg', 0.82);
    return { w: PW, h: PH, data: base64ToBytes(String(url).split(',')[1] || '') };
  }

  function base64ToBytes(b64) {
    if (typeof atob === 'function') {
      var bin = atob(b64);
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) & 0xff;
      return out;
    }
    var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    var clean = String(b64).replace(/[^A-Za-z0-9+/=]/g, '');
    var res = [], buf = 0, bits = 0;
    for (var j = 0; j < clean.length; j++) {
      if (clean.charAt(j) === '=') break;
      buf = (buf << 6) | alphabet.indexOf(clean.charAt(j));
      bits += 6;
      if (bits >= 8) { bits -= 8; res.push((buf >> bits) & 0xff); }
    }
    return new Uint8Array(res);
  }

  /** 单份资料 → PDF 字节；Canvas 失败时抛"请使用浏览器打印另存为 PDF"。 */
  async function renderDocToPdfBytes(item) {
    try {
      if (typeof document === 'undefined' || !document.createElement) throw new Error('no dom');
      /* 先等 dataURL 图像解码完成，确保 drawPage 的 drawImage 同步可用 */
      if (typeof window !== 'undefined' && window.PDFBrand && window.PDFBrand.ready) {
        try { await window.PDFBrand.ready(); } catch (e) { /* 降级：无 LOGO 仍可导出 */ }
      }
      var lines = linesOf(item);
      var pages = [];
      for (var i = 0; i < lines.length; i += LINES_PER_PAGE) pages.push(lines.slice(i, i + LINES_PER_PAGE));
      if (!pages.length) pages.push(['（暂无可展示内容）']);
      var imgs = pages.map(function (chunk, idx) {
        return drawPage(chunk, idx, pages.length, (item && item.fileName) || '客户看板资料');
      });
      return Promise.resolve(assemblePDF(imgs, window.SimaxPDF.widthPt, window.SimaxPDF.heightPt));
    } catch (e) {
      return Promise.reject(new Error('请使用浏览器打印另存为 PDF'));
    }
  }

  /** 触发浏览器下载（file:// 可用）。 */
  function downloadBytes(bytes, fileName, mime) {
    var blob = new Blob([bytes], { type: mime || 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = fileName || 'download';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  function downloadPdf(item) {
    return renderDocToPdfBytes(item).then(function (bytes) {
      downloadBytes(bytes, (item && item.fileName) || '资料.pdf', 'application/pdf');
    });
  }

  function downloadZip(items, zipName) {
    var entries = (items || []).map(function (it) {
      return { path: it.path || it.fileName, bytes: it._bytes || new Uint8Array() };
    });
    var bytes = createZip(entries);
    downloadBytes(bytes, zipName || '客户看板资料.zip', 'application/zip');
    return Promise.resolve();
  }

  return {
    crc32: crc32,
    utf8Bytes: utf8Bytes,
    createZip: createZip,
    assemblePDF: assemblePDF,
    renderDocToPdfBytes: renderDocToPdfBytes,
    downloadPdf: downloadPdf,
    downloadZip: downloadZip
  };
});
