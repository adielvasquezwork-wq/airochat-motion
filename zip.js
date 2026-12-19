/* Minimal zip writer. Entries are deflated when the browser can, stored otherwise.
   Used for the handoff bundles and for dotLottie, which is a zip under another name. */
(function () {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  async function deflate(bytes) {
    if (typeof CompressionStream === 'undefined') return null;
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch (e) { return null; }
  }
  function toBytes(data) {
    if (typeof data === 'string') return new TextEncoder().encode(data);
    if (data instanceof Uint8Array) return data;
    return new Uint8Array(data);
  }
  /* files: [{name, data: string | Uint8Array | ArrayBuffer, store?: boolean}] -> Blob */
  async function makeZip(files) {
    const parts = [];
    const central = [];
    let offset = 0;
    for (const f of files) {
      const raw = toBytes(f.data);
      const name = new TextEncoder().encode(f.name);
      const packed = f.store ? null : await deflate(raw);
      const useDeflate = packed && packed.length < raw.length;
      const body = useDeflate ? packed : raw;
      const crc = crc32(raw);
      const head = new DataView(new ArrayBuffer(30));
      head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true);
      head.setUint16(8, useDeflate ? 8 : 0, true); head.setUint16(10, 0, true); head.setUint16(12, 0x21, true);
      head.setUint32(14, crc, true); head.setUint32(18, body.length, true); head.setUint32(22, raw.length, true);
      head.setUint16(26, name.length, true); head.setUint16(28, 0, true);
      parts.push(new Uint8Array(head.buffer), name, body);
      const cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, useDeflate ? 8 : 0, true); cen.setUint16(12, 0, true); cen.setUint16(14, 0x21, true);
      cen.setUint32(16, crc, true); cen.setUint32(20, body.length, true); cen.setUint32(24, raw.length, true);
      cen.setUint16(28, name.length, true); cen.setUint32(42, offset, true);
      central.push(new Uint8Array(cen.buffer), name);
      offset += 30 + name.length + body.length;
    }
    const cenSize = central.reduce((n, p) => n + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, cenSize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
  }
  /* A dotLottie (.lottie) file holding one animation. */
  async function makeDotLottie(id, json, loop) {
    const manifest = { version: '1', generator: 'Airochat product animations', author: 'Hex', animations: [{ id, speed: 1, loop: !!loop, autoplay: true }] };
    const blob = await makeZip([{ name: 'manifest.json', data: JSON.stringify(manifest) }, { name: 'animations/' + id + '.json', data: json }]);
    return new Uint8Array(await blob.arrayBuffer());
  }
  window.AiroZip = { makeZip, makeDotLottie };
})();
