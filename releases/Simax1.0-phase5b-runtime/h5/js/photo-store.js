/* 现场照片云端存储适配器（photo-store.js）
   ────────────────────────────────────────────────────────────
   目标：照片本体放云端对象存储，业务 JSON 只保存 cos: 引用，避免 base64
   撑爆浏览器本地 5 MiB 配额。存量 data:image/... 照片原样可用；保存时会自动
   尝试批量搬运，搬运失败保留原值并在界面提示，不静默丢数据。 */
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : globalThis;
  if (root.PhotoStore) return;

  var PREFIX = 'cos:';
  var DIR = 'workorder-photos';

  function isRef(v) {
    return typeof v === 'string' && v.indexOf(PREFIX) === 0 && v.length > PREFIX.length;
  }
  function toRef(path) { return PREFIX + String(path || ''); }
  function pathOf(ref) { return String(ref || '').slice(PREFIX.length); }

  function cloud() {
    var C = root.SIMAX_CLOUD;
    if (!C || !C.available || !C.available()) return null;
    if (!C.storage) return null;
    return C;
  }

  async function storagePath(C, name) {
    if (!C || !C.session) return null;
    var s = null;
    try { s = await C.session(); } catch (e) { return null; }
    if (!s || !s.id) return null;
    var st = C.storage;
    var suffix = DIR + '/' + name;
    var p = null;
    try {
      if (typeof st.sharedPath === 'function') p = st.sharedPath(s.id, suffix);
      else if (typeof st.userPath === 'function') p = st.userPath(s.id, suffix);
    } catch (e) { return null; }
    if (p && typeof p === 'object') p = p.path || p.data || null;
    return typeof p === 'string' && p ? p : null;
  }

  function dataUrlToBlob(dataUrl) {
    var s = String(dataUrl || '');
    var i = s.indexOf(',');
    if (i < 0 || s.slice(0, 5) !== 'data:') throw new Error('不是有效的图片数据');
    var meta = s.slice(5, i);
    var type = (meta.split(';')[0] || 'image/jpeg');
    var raw = atob(s.slice(i + 1));
    var bytes = new Uint8Array(raw.length);
    for (var k = 0; k < raw.length; k++) bytes[k] = raw.charCodeAt(k);
    return { blob: new Blob([bytes], { type: type }), type: type };
  }

  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      if (typeof FileReader !== 'undefined') {
        var fr = new FileReader();
        fr.onload = function () { resolve(String(fr.result || '')); };
        fr.onerror = function () { reject(new Error('读取照片失败')); };
        fr.readAsDataURL(blob);
        return;
      }
      if (blob && typeof blob.arrayBuffer === 'function') {
        blob.arrayBuffer().then(function (buf) {
          var u = new Uint8Array(buf), bin = '';
          for (var i = 0; i < u.length; i++) bin += String.fromCharCode(u[i]);
          resolve('data:application/octet-stream;base64,' + btoa(bin));
        }).catch(function (e) { reject(e); });
        return;
      }
      reject(new Error('当前环境不支持读取照片'));
    });
  }

  function fileName() {
    var d = new Date();
    var stamp = '' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') +
      String(d.getDate()).padStart(2, '0') + '-' + String(d.getHours()).padStart(2, '0') +
      String(d.getMinutes()).padStart(2, '0') + String(d.getSeconds()).padStart(2, '0');
    return stamp + '-' + Math.random().toString(36).slice(2, 8) + '.jpg';
  }

  /** dataURL → 上传 → 返回 cos: 引用；失败返回 null（调用方负责提示与兜底）。 */
  async function uploadDataUrl(dataUrl) {
    var C = cloud();
    if (!C || typeof dataUrl !== 'string' || dataUrl.indexOf('data:image/') !== 0) return null;
    var p = await storagePath(C, fileName());
    if (!p) return null;
    var pair;
    try { pair = dataUrlToBlob(dataUrl); } catch (e) { return null; }
    var r = null;
    try { r = await C.storage.upload(p, pair.blob, { contentType: pair.type, upsert: false }); }
    catch (e) { return null; }
    if (r && r.error) return null;
    return toRef(p);
  }

  /** 把 S.photos 里所有 data:image/ 照片搬到云端；失败项保留原值。 */
  async function offloadPhotos(photos) {
    var changed = 0, failed = 0;
    if (!photos || typeof photos !== 'object') return { changed: changed, failed: failed };
    for (var g of Object.keys(photos)) {
      var arr = photos[g];
      if (!Array.isArray(arr)) continue;
      for (var i = 0; i < arr.length; i++) {
        var v = arr[i];
        if (typeof v !== 'string' || v.indexOf('data:image/') !== 0) continue;
        var ref = await uploadDataUrl(v);
        if (ref) { arr[i] = ref; changed++; } else { failed++; }
      }
    }
    return { changed: changed, failed: failed };
  }

  /** PDF 导出前把 cos: 引用还原成 dataURL；失败项返回空串，由调用方计数提示。 */
  async function hydrate(photos) {
    var out = {}, failed = 0;
    if (!photos || typeof photos !== 'object') return { photos: out, failed: failed };
    for (var g of Object.keys(photos)) {
      out[g] = [];
      for (var v of (Array.isArray(photos[g]) ? photos[g] : [])) {
        if (!isRef(v)) { out[g].push(v); continue; }
        var d = await downloadDataUrl(v);
        if (d) out[g].push(d); else { out[g].push(''); failed++; }
      }
    }
    return { photos: out, failed: failed };
  }

  async function downloadDataUrl(ref) {
    var C = cloud();
    if (!C || !isRef(ref)) return '';
    var r = null;
    try { r = await C.storage.download(pathOf(ref)); } catch (e) { return ''; }
    var blob = (r && r.data) || r;
    if (!blob) return '';
    try { return await blobToDataUrl(blob); } catch (e) { return ''; }
  }

  /** 页面缩略图用短期签名 URL；失败返回空串。 */
  async function signedUrl(ref, ttl) {
    var C = cloud();
    if (!C || !isRef(ref)) return '';
    var r = null;
    try { r = await C.storage.createSignedUrl(pathOf(ref), ttl || 600); } catch (e) { return ''; }
    if (!r) return '';
    if (typeof r === 'string') return r;
    if (r.error) return '';
    var d = r.data;
    if (typeof d === 'string') return d;
    return (d && (d.url || d.signedUrl)) || '';
  }

  async function resolveSources(refs) {
    var map = {}, unique = [];
    (Array.isArray(refs) ? refs : []).forEach(function (v) {
      if (isRef(v) && unique.indexOf(v) < 0) unique.push(v);
    });
    for (var ref of unique) map[ref] = await signedUrl(ref);
    return map;
  }

  var api = {
    PREFIX: PREFIX,
    isRef: isRef,
    toRef: toRef,
    pathOf: pathOf,
    cloudReady: function () { return !!cloud(); },
    uploadDataUrl: uploadDataUrl,
    offloadPhotos: offloadPhotos,
    hydrate: hydrate,
    downloadDataUrl: downloadDataUrl,
    signedUrl: signedUrl,
    resolveSources: resolveSources,
    _dataUrlToBlob: dataUrlToBlob,
    _blobToDataUrl: blobToDataUrl
  };

  root.PhotoStore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
