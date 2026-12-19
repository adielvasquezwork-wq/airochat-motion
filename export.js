/* Renders a Lottie to video or a still, in the browser.
   Frames come from lottie-web's canvas renderer, optionally over the background image. */
(function () {
  const libs = {};
  function lib(url, global) {
    return libs[url] || (libs[url] = new Promise((res, rej) => {
      if (window[global]) return res(window[global]);
      const s = document.createElement('script');
      s.src = url;
      s.onload = () => res(window[global]);
      s.onerror = () => { delete libs[url]; rej(new Error('Could not load the encoder.')); };
      document.head.appendChild(s);
    }));
  }
  const even = n => Math.round(n / 2) * 2;
  const pause = () => new Promise(r => setTimeout(r, 0));

  /* Off-screen player: returns {draw(frame) -> canvas, frames, fps, destroy} */
  function makeRenderer(data, opts) {
    const scale = opts.scale || 1;
    const bg = opts.bg; // {img, w, h, off:[x,y]} or {flat:'#hex'} or null
    const outW = even((bg && bg.img ? bg.w : data.w) * scale);
    const outH = even((bg && bg.img ? bg.h : data.h) * scale);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-99999px;top:0;width:' + data.w * scale + 'px;height:' + data.h * scale + 'px;pointer-events:none';
    document.body.appendChild(host);
    const anim = lottie.loadAnimation({ container: host, renderer: 'canvas', loop: false, autoplay: false, animationData: JSON.parse(JSON.stringify(data)), rendererSettings: { clearCanvas: true, dpr: 1 } });
    const out = document.createElement('canvas');
    out.width = outW; out.height = outH;
    const g = out.getContext('2d');
    const off = bg && bg.img ? bg.off : [0, 0];
    return {
      canvas: out, width: outW, height: outH, fps: data.fr,
      draw(frame) {
        anim.goToAndStop(frame, true);
        g.clearRect(0, 0, outW, outH);
        if (bg && bg.img) g.drawImage(bg.img, 0, 0, outW, outH);
        else if (bg && bg.flat) { g.fillStyle = bg.flat; g.fillRect(0, 0, outW, outH); }
        const src = host.querySelector('canvas');
        if (src) g.drawImage(src, off[0] * scale, off[1] * scale, data.w * scale, data.h * scale);
        return out;
      },
      destroy() { anim.destroy(); host.remove(); },
    };
  }

  async function video(data, kind, opts, onProgress) {
    if (!('VideoEncoder' in window)) throw new Error('This browser cannot encode video here. Chrome, Edge or Safari 17 and later can.');
    const fps = opts.fps || 30;
    const first = data.ip || 0, last = opts.endFrame || data.op;
    const seconds = (last - first) / data.fr;
    const total = Math.max(1, Math.round(seconds * fps));
    const bg = opts.bg || { flat: '#F5F3EF' }; // video has no alpha: always paint something behind
    const r = makeRenderer(data, { scale: opts.scale, bg });
    try {
      const Mux = kind === 'mp4' ? await lib('vendor/mp4-muxer.js', 'Mp4Muxer') : await lib('vendor/webm-muxer.js', 'WebMMuxer');
      const codecs = kind === 'mp4' ? ['avc1.640034', 'avc1.640028', 'avc1.4d0034', 'avc1.42003e', 'avc1.42001f'] : ['vp09.00.41.08', 'vp09.00.10.08', 'vp8'];
      const bitrate = Math.round(Math.min(24e6, r.width * r.height * fps * 0.12));
      let codec = null;
      for (const c of codecs) {
        try { if ((await VideoEncoder.isConfigSupported({ codec: c, width: r.width, height: r.height, bitrate, framerate: fps })).supported) { codec = c; break; } } catch (e) {}
      }
      if (!codec) throw new Error('This browser cannot encode ' + kind.toUpperCase() + ' at this size. Try 1x.');
      const target = new Mux.ArrayBufferTarget();
      const muxer = kind === 'mp4'
        ? new Mux.Muxer({ target, video: { codec: 'avc', width: r.width, height: r.height, frameRate: fps }, fastStart: 'in-memory' })
        : new Mux.Muxer({ target, video: { codec: codec.startsWith('vp8') ? 'V_VP8' : 'V_VP9', width: r.width, height: r.height, frameRate: fps } });
      let err = null;
      const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: e => { err = e; } });
      enc.configure(Object.assign({ codec, width: r.width, height: r.height, bitrate, framerate: fps }, kind === 'mp4' ? { avc: { format: 'avc' } } : {}));
      let lastYield = performance.now();
      for (let n = 0; n < total; n++) {
        if (err) throw err;
        const cv = r.draw(first + (n / fps) * data.fr);
        const vf = new VideoFrame(cv, { timestamp: Math.round(n * 1e6 / fps), duration: Math.round(1e6 / fps) });
        enc.encode(vf, { keyFrame: n % (fps * 2) === 0 });
        vf.close();
        while (enc.encodeQueueSize > 4) await new Promise(res => setTimeout(res, 4));
        if (performance.now() - lastYield > 24) { onProgress && onProgress((n + 1) / total); await pause(); lastYield = performance.now(); }
      }
      if (err) throw err;
      await enc.flush();
      enc.close();
      muxer.finalize();
      return new Blob([target.buffer], { type: kind === 'mp4' ? 'video/mp4' : 'video/webm' });
    } finally { r.destroy(); }
  }

  async function still(data, opts) {
    const r = makeRenderer(data, { scale: opts.scale || 2, bg: opts.bg || null });
    try {
      const cv = r.draw(opts.frame);
      return await new Promise(res => cv.toBlob(res, 'image/png'));
    } finally { r.destroy(); }
  }

  window.AiroExport = { video, still };
})();
