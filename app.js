(() => {
    'use strict';

    /* ======================================================================
     * Settings
     * ==================================================================== */
    const DEFAULTS = Object.freeze({
        width: 400,
        height: 150,
        fit: 'contain', // contain | cover | stretch
        padding: 0,
        bg: '#ffffff',
        removeBg: false,
        tolerance: 15,
        trim: false,
        format: 'png', // jpeg | png | webp
        quality: 92,
        namePattern: '{name}-{w}x{h}', // tokens: {name} {w} {h} {n}
    });
    const STORE_KEY = 'batch-image-resizer:settings:v1';
    const MAX_CONCURRENT = 3;

    function loadSettings() {
        try {
            const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
            const merged = {
                ...DEFAULTS,
                ...(saved && typeof saved === 'object' ? saved : {})
            };
            if (typeof merged.namePattern !== 'string' || !merged.namePattern.trim()) merged.namePattern = DEFAULTS.namePattern;
            return merged;
        } catch {
            return {
                ...DEFAULTS
            };
        }
    }

    function saveSettings() {
        try {
            localStorage.setItem(STORE_KEY, JSON.stringify(settings));
        } catch {
            /* storage unavailable */
        }
    }
    let settings = loadSettings();

    /* ======================================================================
     * State
     * ==================================================================== */
    const items = []; // { id, file, name, customBase, status, blob, url, srcW, srcH, outW, outH, error, el }
    let nextId = 1;
    let generation = 0; // bumps when settings change; stale results are discarded
    let active = 0;

    /* ======================================================================
     * DOM refs
     * ==================================================================== */
    const $ = (id) => document.getElementById(id);
    const el = {
        w: $('w'),
        h: $('h'),
        resetSize: $('resetSize'),
        resetAll: $('resetAll'),
        fitHint: $('fitHint'),
        padRow: $('padRow'),
        padding: $('padding'),
        padVal: $('padVal'),
        bg: $('bg'),
        bgHex: $('bgHex'),
        removeBg: $('removeBg'),
        tolRow: $('tolRow'),
        tol: $('tol'),
        tolVal: $('tolVal'),
        trim: $('trim'),
        qualityRow: $('qualityRow'),
        quality: $('quality'),
        qVal: $('qVal'),
        namePattern: $('namePattern'),
        resetName: $('resetName'),
        patternExt: $('patternExt'),
        patternPreview: $('patternPreview'),
        drop: $('drop'),
        fileInput: $('fileInput'),
        dropTitle: $('dropTitle'),
        dropSub: $('dropSub'),
        toolbar: $('toolbar'),
        statsText: $('statsText'),
        bar: $('bar'),
        zipBtn: $('zipBtn'),
        zipLabel: $('zipLabel'),
        clearBtn: $('clearBtn'),
        grid: $('grid'),
        dragOverlay: $('dragOverlay'),
        toast: $('toast'),
        tagline: $('tagline'),
        viewer: $('viewer'),
        vTitle: $('vTitle'),
        vClose: $('vClose'),
        vOrig: $('vOrig'),
        vOut: $('vOut'),
        vOrigMeta: $('vOrigMeta'),
        vOutMeta: $('vOutMeta'),
        vName: $('vName'),
        vExt: $('vExt'),
        vDownload: $('vDownload'),
    };

    /* ======================================================================
     * Settings UI
     * ==================================================================== */
    const FIT_HINTS = {
        contain: 'Whole image visible; empty space is filled with the background colour.',
        cover: 'Fills the whole frame; edges that overflow are cropped.',
        stretch: 'Forced to the exact size; may distort proportions.',
    };

    function syncUI() {
        el.w.value = settings.width;
        el.h.value = settings.height;
        el.resetSize.hidden = settings.width === DEFAULTS.width && settings.height === DEFAULTS.height;
        document.querySelectorAll('input[name=fit]').forEach(r => {
            r.checked = r.value === settings.fit;
        });
        el.fitHint.textContent = FIT_HINTS[settings.fit];
        el.padRow.hidden = settings.fit === 'cover';
        el.padding.value = settings.padding;
        el.padVal.textContent = settings.padding + ' px';
        el.bg.value = settings.bg;
        el.bgHex.value = settings.bg;
        document.querySelectorAll('.swatch').forEach(s => s.setAttribute('aria-pressed', String(s.dataset.color === settings.bg)));
        el.removeBg.checked = settings.removeBg;
        el.tolRow.hidden = !settings.removeBg;
        el.tol.value = settings.tolerance;
        el.tolVal.textContent = settings.tolerance;
        el.trim.checked = settings.trim;
        document.querySelectorAll('input[name=format]').forEach(r => {
            r.checked = r.value === settings.format;
        });
        el.qualityRow.hidden = settings.format === 'png';
        el.quality.value = settings.quality;
        el.qVal.textContent = settings.quality + '%';
        if (document.activeElement !== el.namePattern) el.namePattern.value = settings.namePattern;
        el.resetName.hidden = settings.namePattern === DEFAULTS.namePattern;
        el.patternExt.textContent = '.' + extForMime('image/' + settings.format);
        syncPatternPreview();
        document.documentElement.style.setProperty('--ar', `${settings.width} / ${settings.height}`);
        const bgName = settings.bg === '#ffffff' ? 'a white' : settings.bg === '#000000' ? 'a black' : 'a ' + settings.bg;
        el.tagline.textContent = `Resize to ${settings.width} × ${settings.height} on ${bgName} background, in bulk.`;
    }

    let reprocessTimer = 0;

    function update(patch, {
        reprocess = true,
        immediate = false
    } = {}) {
        settings = {
            ...settings,
            ...patch
        };
        saveSettings();
        syncUI();
        if (!reprocess) return;
        clearTimeout(reprocessTimer);
        reprocessTimer = setTimeout(reprocessAll, immediate ? 0 : 250);
    }

    const clampInt = (v, lo, hi, fallback) => {
        const n = Math.round(Number(v));
        return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
    };

    el.w.addEventListener('change', () => update({
        width: clampInt(el.w.value, 1, 8000, settings.width)
    }, {
        immediate: true
    }));
    el.h.addEventListener('change', () => update({
        height: clampInt(el.h.value, 1, 8000, settings.height)
    }, {
        immediate: true
    }));
    el.resetSize.addEventListener('click', () => update({
        width: DEFAULTS.width,
        height: DEFAULTS.height
    }, {
        immediate: true
    }));
    el.resetAll.addEventListener('click', () => {
        update({
            ...DEFAULTS
        }, {
            immediate: true
        });
        refreshAllNames();
    });
    document.querySelectorAll('input[name=fit]').forEach(r => r.addEventListener('change', () => update({
        fit: r.value
    }, {
        immediate: true
    })));
    el.padding.addEventListener('input', () => update({
        padding: Number(el.padding.value)
    }));
    el.bg.addEventListener('input', () => update({
        bg: el.bg.value.toLowerCase()
    }));
    el.bgHex.addEventListener('change', () => {
        let v = el.bgHex.value.trim();
        if (!v.startsWith('#')) v = '#' + v;
        if (/^#[0-9a-f]{3}$/i.test(v)) v = '#' + v.slice(1).split('').map(c => c + c).join('');
        if (/^#[0-9a-f]{6}$/i.test(v)) update({
            bg: v.toLowerCase()
        }, {
            immediate: true
        });
        else {
            el.bgHex.value = settings.bg;
            toast('Enter a hex colour like #ffffff');
        }
    });
    document.querySelectorAll('.swatch').forEach(s => s.addEventListener('click', () => update({
        bg: s.dataset.color
    }, {
        immediate: true
    })));
    el.removeBg.addEventListener('change', () => update({
        removeBg: el.removeBg.checked
    }, {
        immediate: true
    }));
    el.tol.addEventListener('input', () => update({
        tolerance: Number(el.tol.value)
    }));
    el.trim.addEventListener('change', () => update({
        trim: el.trim.checked
    }, {
        immediate: true
    }));
    document.querySelectorAll('input[name=format]').forEach(r => r.addEventListener('change', () => update({
        format: r.value
    }, {
        immediate: true
    })));
    el.quality.addEventListener('input', () => update({
        quality: Number(el.quality.value)
    }));

    // File-name pattern: renaming never needs a re-render, only a label refresh.
    el.namePattern.addEventListener('input', () => {
        update({
            namePattern: el.namePattern.value
        }, {
            reprocess: false
        });
        refreshAllNames();
    });
    el.namePattern.addEventListener('change', () => {
        if (!el.namePattern.value.trim()) update({
            namePattern: DEFAULTS.namePattern
        }, {
            reprocess: false
        });
        refreshAllNames();
    });
    el.resetName.addEventListener('click', () => {
        update({
            namePattern: DEFAULTS.namePattern
        }, {
            reprocess: false
        });
        refreshAllNames();
    });
    document.querySelectorAll('.token').forEach(b => {
        b.addEventListener('mousedown', (e) => e.preventDefault()); // keep caret in the pattern field
        b.addEventListener('click', () => {
            const inp = el.namePattern;
            const start = inp.selectionStart ?? inp.value.length;
            const end = inp.selectionEnd ?? start;
            inp.setRangeText(b.dataset.token, start, end, 'end');
            inp.focus();
            inp.dispatchEvent(new Event('input'));
        });
    });

    /* ======================================================================
     * Adding files
     * ==================================================================== */
    const IMAGE_EXT = /\.(jpe?g|jfif|png|gif|webp|bmp|svg|avif|ico|tiff?|heic|heif)$/i;

    function addFiles(fileList) {
        const files = Array.from(fileList || []);
        if (!files.length) return;
        const images = files.filter(f => (f.type && f.type.startsWith('image/')) || IMAGE_EXT.test(f.name || ''));
        const skipped = files.length - images.length;
        let pasteCount = 0;
        for (const file of images) {
            let name = file.name || '';
            if (!name || /^image\.(png|jpe?g)$/i.test(name)) name = `pasted-${Date.now().toString(36)}-${++pasteCount}.png`;
            const item = {
                id: nextId++,
                file,
                name,
                customBase: null, // set when the user renames this image
                status: 'queued',
                blob: null,
                url: null,
                error: ''
            };
            items.push(item);
            createCard(item);
        }
        if (skipped) toast(`Skipped ${skipped} file${skipped > 1 ? 's' : ''} that ${skipped > 1 ? "aren't images" : "isn't an image"}`);
        refreshAllNames(); // {n} padding may change as the list grows
        refreshChrome();
        pump();
    }

    el.fileInput.addEventListener('change', () => {
        addFiles(el.fileInput.files);
        el.fileInput.value = '';
    });

    // Drag & drop anywhere on the page
    let dragDepth = 0;
    const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
    window.addEventListener('dragenter', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        dragDepth++;
        el.dragOverlay.classList.add('show');
        el.drop.classList.add('over');
    });
    window.addEventListener('dragover', (e) => {
        if (hasFiles(e)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
        }
    });
    window.addEventListener('dragleave', (e) => {
        if (!hasFiles(e)) return;
        dragDepth = Math.max(0, dragDepth - 1);
        if (!dragDepth) {
            el.dragOverlay.classList.remove('show');
            el.drop.classList.remove('over');
        }
    });
    window.addEventListener('drop', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        dragDepth = 0;
        el.dragOverlay.classList.remove('show');
        el.drop.classList.remove('over');
        addFiles(e.dataTransfer.files);
    });

    // Paste images from clipboard
    document.addEventListener('paste', (e) => {
        const target = e.target;
        if (target && (target.tagName === 'INPUT' && target.type === 'text')) return;
        const files = Array.from(e.clipboardData?.files || []);
        if (files.length) {
            e.preventDefault();
            addFiles(files);
        }
    });

    /* ======================================================================
     * Processing queue
     * ==================================================================== */
    function pump() {
        while (active < MAX_CONCURRENT) {
            const item = items.find(i => i.status === 'queued');
            if (!item) break;
            item.status = 'processing';
            updateCard(item);
            active++;
            const gen = generation;
            processItem(item, gen).finally(() => {
                active--;
                refreshChrome();
                pump();
            });
        }
    }

    function reprocessAll() {
        generation++;
        for (const item of items) {
            if (item.status === 'error') continue;
            item.status = 'queued';
            updateCard(item);
        }
        refreshChrome();
        pump();
    }

    async function processItem(item, gen) {
        const s = {
            ...settings
        };
        let decoded = null;
        try {
            decoded = await decode(item.file);
            const blob = await renderImage(decoded.src, decoded.w, decoded.h, s);
            if (gen !== generation || !items.includes(item)) return;
            if (item.url) URL.revokeObjectURL(item.url);
            item.blob = blob;
            item.url = URL.createObjectURL(blob);
            item.srcW = decoded.w;
            item.srcH = decoded.h;
            item.outW = s.width;
            item.outH = s.height;
            item.status = 'done';
            item.error = '';
        } catch (err) {
            if (gen !== generation || !items.includes(item)) return;
            console.warn('Failed to process', item.name, err);
            item.status = 'error';
            item.error = "Couldn't read this file. The format may not be supported by your browser (HEIC/TIFF often aren't).";
        } finally {
            if (decoded) decoded.cleanup();
        }
        updateCard(item);
    }

    /* ======================================================================
     * Image pipeline
     * ==================================================================== */
    function makeCanvas(w, h) {
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(w));
        c.height = Math.max(1, Math.round(h));
        return c;
    }

    async function decode(file) {
        const isSvg = /svg/i.test(file.type) || /\.svg$/i.test(file.name || '');
        if (typeof createImageBitmap === 'function' && !isSvg) {
            for (const opts of [{
                    imageOrientation: 'from-image'
                }, undefined]) {
                try {
                    const bmp = opts ? await createImageBitmap(file, opts) : await createImageBitmap(file);
                    return {
                        src: bmp,
                        w: bmp.width,
                        h: bmp.height,
                        cleanup: () => bmp.close && bmp.close()
                    };
                } catch {
                    /* try next strategy */
                }
            }
        }
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
        try {
            await img.decode();
        } catch (e) {
            URL.revokeObjectURL(url);
            throw e;
        }
        let w = img.naturalWidth,
            h = img.naturalHeight;
        if (!w || !h) {
            w = 1200;
            h = 1200;
        } // SVG with no intrinsic size
        return {
            src: img,
            w,
            h,
            cleanup: () => URL.revokeObjectURL(url)
        };
    }

    /** High-quality downscale: halve repeatedly, then a final resize. */
    function drawScaled(src, sx, sy, sw, sh, dw, dh) {
        let cur = src,
            cx = sx,
            cy = sy,
            cw = sw,
            ch = sh;
        while (cw / 2 >= dw && ch / 2 >= dh && cw > 2 && ch > 2) {
            const nw = Math.max(1, Math.round(cw / 2)),
                nh = Math.max(1, Math.round(ch / 2));
            const step = makeCanvas(nw, nh);
            const sctx = step.getContext('2d');
            sctx.imageSmoothingEnabled = true;
            sctx.imageSmoothingQuality = 'high';
            sctx.drawImage(cur, cx, cy, cw, ch, 0, 0, nw, nh);
            cur = step;
            cx = 0;
            cy = 0;
            cw = nw;
            ch = nh;
        }
        const out = makeCanvas(dw, dh);
        const ctx = out.getContext('2d', {
            willReadFrequently: true
        });
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(cur, cx, cy, cw, ch, 0, 0, out.width, out.height);
        return out;
    }

    const tolToDist = (t) => t * 2.2; // slider 1–60 → RGB distance ~2–132

    /**
     * Find the dominant colour along the image border.
     * Returns [r,g,b] if the border is mostly one plain colour, else null.
     * Returns 'transparent' if the border is mostly transparent.
     */
    function borderColor(d, w, h) {
        const buckets = new Map();
        let total = 0,
            transparent = 0;
        const visit = (x, y) => {
            const i = (y * w + x) * 4;
            total++;
            if (d[i + 3] < 200) {
                if (d[i + 3] < 16) transparent++;
                return;
            }
            const key = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
            let b = buckets.get(key);
            if (!b) {
                b = [0, 0, 0, 0];
                buckets.set(key, b);
            }
            b[0] += d[i];
            b[1] += d[i + 1];
            b[2] += d[i + 2];
            b[3]++;
        };
        for (let x = 0; x < w; x++) {
            visit(x, 0);
            if (h > 1) visit(x, h - 1);
        }
        for (let y = 1; y < h - 1; y++) {
            visit(0, y);
            if (w > 1) visit(w - 1, y);
        }
        if (!total) return null;
        if (transparent / total > 0.5) return 'transparent';
        let best = null;
        for (const b of buckets.values())
            if (!best || b[3] > best[3]) best = b;
        if (!best || best[3] / total < 0.3) return null; // border too varied: not a plain backdrop
        return [best[0] / best[3], best[1] / best[3], best[2] / best[3]];
    }

    /** Bounding box of non-background content, in source pixel coordinates. */
    function findContentBox(src, sw, sh, s) {
        const a = Math.min(1, 1000 / Math.max(sw, sh));
        const aw = Math.max(1, Math.round(sw * a)),
            ah = Math.max(1, Math.round(sh * a));
        const c = makeCanvas(aw, ah);
        const ctx = c.getContext('2d', {
            willReadFrequently: true
        });
        ctx.drawImage(src, 0, 0, aw, ah);
        const d = ctx.getImageData(0, 0, aw, ah).data;
        const bg = borderColor(d, aw, ah);
        if (bg === null) return null; // no clear background, nothing to trim
        const thr = Math.max(24, tolToDist(s.tolerance));
        const thr2 = thr * thr;
        let minX = aw,
            minY = ah,
            maxX = -1,
            maxY = -1;
        for (let y = 0; y < ah; y++) {
            for (let x = 0; x < aw; x++) {
                const i = (y * aw + x) * 4;
                if (d[i + 3] <= 16) continue;
                if (bg !== 'transparent') {
                    const dr = d[i] - bg[0],
                        dg = d[i + 1] - bg[1],
                        db = d[i + 2] - bg[2];
                    if (dr * dr + dg * dg + db * db <= thr2) continue;
                }
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
        if (maxX < 0) return null;
        const x0 = Math.max(0, (minX - 1) / a),
            y0 = Math.max(0, (minY - 1) / a);
        const x1 = Math.min(sw, (maxX + 2) / a),
            y1 = Math.min(sh, (maxY + 2) / a);
        return {
            x: x0,
            y: y0,
            w: x1 - x0,
            h: y1 - y0
        };
    }

    /**
     * Replace a plain backdrop: flood-fill from the edges through pixels close to the
     * border colour and make them transparent, with a soft feathered edge.
     */
    function removeBackground(canvas, threshold) {
        const w = canvas.width,
            h = canvas.height;
        const ctx = canvas.getContext('2d', {
            willReadFrequently: true
        });
        const img = ctx.getImageData(0, 0, w, h);
        const d = img.data;
        const bg = borderColor(d, w, h);
        if (!Array.isArray(bg)) return; // transparent (already handled) or no plain backdrop
        const hi = threshold * 1.6 + 6;
        const n = w * h;
        const seen = new Uint8Array(n);
        const stack = new Int32Array(n);
        let sp = 0;

        const visit = (p) => {
            if (seen[p]) return;
            const i = p * 4;
            const a = d[i + 3];
            if (a < 8) {
                seen[p] = 1;
                stack[sp++] = p;
                return;
            }
            const dr = d[i] - bg[0],
                dg = d[i + 1] - bg[1],
                db = d[i + 2] - bg[2];
            const dist = Math.sqrt(dr * dr + dg * dg + db * db);
            if (dist <= threshold) {
                seen[p] = 1;
                d[i + 3] = 0;
                stack[sp++] = p;
            } else if (dist <= hi) {
                seen[p] = 1;
                d[i + 3] = Math.round(a * (dist - threshold) / (hi - threshold));
            }
        };

        for (let x = 0; x < w; x++) {
            visit(x);
            visit((h - 1) * w + x);
        }
        for (let y = 0; y < h; y++) {
            visit(y * w);
            visit(y * w + w - 1);
        }
        while (sp) {
            const p = stack[--sp];
            const x = p % w;
            if (x > 0) visit(p - 1);
            if (x < w - 1) visit(p + 1);
            if (p >= w) visit(p - w);
            if (p < n - w) visit(p + w);
        }
        ctx.putImageData(img, 0, 0);
    }

    async function renderImage(src, sw, sh, s) {
        const W = s.width,
            H = s.height;
        let cx = 0,
            cy = 0,
            cw = sw,
            ch = sh;
        if (s.trim) {
            const box = findContentBox(src, sw, sh, s);
            if (box && box.w >= 1 && box.h >= 1)({
                x: cx,
                y: cy,
                w: cw,
                h: ch
            } = box);
        }

        let dx, dy, dw, dh;
        if (s.fit === 'cover') {
            const scale = Math.max(W / cw, H / ch);
            const vw = W / scale,
                vh = H / scale;
            cx += (cw - vw) / 2;
            cy += (ch - vh) / 2;
            cw = vw;
            ch = vh;
            dx = 0;
            dy = 0;
            dw = W;
            dh = H;
        } else {
            const pad = Math.max(0, Math.min(s.padding, Math.floor((Math.min(W, H) - 2) / 2)));
            const iw = Math.max(1, W - pad * 2),
                ih = Math.max(1, H - pad * 2);
            if (s.fit === 'stretch') {
                dw = iw;
                dh = ih;
            } else {
                const scale = Math.min(iw / cw, ih / ch);
                dw = Math.max(1, Math.round(cw * scale));
                dh = Math.max(1, Math.round(ch * scale));
            }
            dx = Math.round((W - dw) / 2);
            dy = Math.round((H - dh) / 2);
        }

        const layer = drawScaled(src, cx, cy, cw, ch, dw, dh);
        if (s.removeBg) removeBackground(layer, tolToDist(s.tolerance));

        const out = makeCanvas(W, H);
        const ctx = out.getContext('2d');
        ctx.fillStyle = s.bg;
        ctx.fillRect(0, 0, W, H);
        ctx.drawImage(layer, dx, dy);

        const type = 'image/' + s.format;
        return new Promise((resolve, reject) => {
            out.toBlob((b) => (b ? resolve(b) : reject(new Error('Encoding failed'))),
                type, s.format === 'png' ? undefined : s.quality / 100);
        });
    }

    /* ======================================================================
     * File naming
     * A per-image custom name wins; otherwise the pattern from settings is
     * applied. The extension always follows the output format and is never
     * part of what the user edits.
     * ==================================================================== */
    const NAME_MAX = 150;
    const cleanBase = (s) => String(s)
        .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-') // characters not allowed in file names
        .replace(/^[\s.]+|[\s.]+$/g, '') // no leading dots (hidden files) or trailing dots/spaces
        .slice(0, NAME_MAX)
        .trim();
    const stripExt = (name) => String(name || '').replace(/\.[^.]+$/, '');
    const extForMime = (mime) => mime === 'image/jpeg' ? 'jpg' : (String(mime).split('/')[1] || 'png');
    const padIndex = (i) => String(i).padStart(String(Math.max(1, items.length)).length, '0');

    function applyPattern(pattern, vars) {
        return cleanBase(String(pattern || '').replace(/\{(name|w|h|n)\}/gi, (_, k) => vars[k.toLowerCase()]));
    }

    function autoBase(item) {
        const idx = items.indexOf(item);
        const original = cleanBase(stripExt(item.name)) || 'image';
        return applyPattern(settings.namePattern, {
            name: original,
            w: item.outW || settings.width,
            h: item.outH || settings.height,
            n: padIndex(idx < 0 ? items.length + 1 : idx + 1),
        }) || original;
    }

    const baseFor = (item) => item.customBase || autoBase(item);
    const extFor = (item) => extForMime(item.blob ? item.blob.type : 'image/' + settings.format);
    const fileNameFor = (item) => `${baseFor(item)}.${extFor(item)}`;

    /** Store a user-typed name. Empty (or identical to the automatic name) means "follow the pattern". */
    function setCustomName(item, raw) {
        const v = cleanBase(String(raw || '').trim().replace(IMAGE_EXT, ''));
        item.customBase = v && v !== autoBase(item) ? v : null;
    }

    function syncPatternPreview() {
        const first = items[0];
        const pattern = settings.namePattern;
        const sample = first ? (cleanBase(stripExt(first.name)) || 'image') : 'photo';
        const base = applyPattern(pattern, {
            name: sample,
            w: settings.width,
            h: settings.height,
            n: padIndex(1)
        }) || sample;
        const unique = /\{(name|n)\}/i.test(pattern);
        el.patternPreview.textContent = unique ?
            `Example: ${base}.${extForMime('image/' + settings.format)}` :
            `Every image will be named “${base}”. Add {name} or {n} to keep them apart (duplicates in the ZIP get -2, -3…).`;
        el.patternPreview.classList.toggle('warn', !unique);
    }

    function refreshAllNames() {
        items.forEach(renderName);
        syncPatternPreview();
        syncViewer();
    }

    /* ======================================================================
     * Cards
     * ==================================================================== */
    const ICON_DL = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg>';
    const ICON_X = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
    const ICON_PEN = '<svg class="pen" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';

    function createCard(item) {
        const li = document.createElement('li');
        li.className = 'card';
        li.innerHTML = `
      <button type="button" class="thumb">
        <span class="frame"><span class="placeholder"></span></span>
        <span class="overlay"><span class="spinner"></span></span>
      </button>
      <div class="card-body">
        <div class="info">
          <div class="name">
            <button type="button" class="name-btn"><span class="name-text"></span><span class="name-ext"></span>${ICON_PEN}</button>
            <span class="name-edit">
              <input class="name-input" type="text" spellcheck="false" autocomplete="off" maxlength="${NAME_MAX}" aria-label="File name">
              <span class="name-ext"></span>
            </span>
          </div>
          <div class="meta"></div>
        </div>
        <button type="button" class="btn icon dl" aria-label="Download">${ICON_DL}</button>
        <button type="button" class="btn icon ghost-danger rm" aria-label="Remove">${ICON_X}</button>
      </div>`;
        const nameBtn = li.querySelector('.name-btn');
        const nameInput = li.querySelector('.name-input');
        nameBtn.addEventListener('click', () => startRename(item));
        nameInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                finishRename(item, true);
                nameBtn.focus();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                finishRename(item, false);
                nameBtn.focus();
            }
        });
        nameInput.addEventListener('blur', () => finishRename(item, true));
        li.querySelector('.thumb').addEventListener('click', () => {
            if (item.status !== 'error') openViewer(item);
        });
        li.querySelector('.dl').addEventListener('click', () => downloadItem(item));
        li.querySelector('.rm').addEventListener('click', () => removeItem(item));
        item.el = li;
        el.grid.appendChild(li);
        updateCard(item);
    }

    function updateCard(item) {
        const li = item.el;
        if (!li) return;
        li.dataset.state = item.status;
        const frame = li.querySelector('.frame');
        const meta = li.querySelector('.meta');
        const dl = li.querySelector('.dl');
        const thumb = li.querySelector('.thumb');

        if (item.url) {
            let img = frame.querySelector('img');
            if (!img) {
                frame.innerHTML = '';
                img = document.createElement('img');
                img.alt = '';
                frame.appendChild(img);
            }
            if (img.src !== item.url) img.src = item.url;
        }
        thumb.setAttribute('aria-label', `Preview ${item.name}`);
        dl.disabled = item.status !== 'done';
        renderName(item);

        if (item.status === 'done') meta.textContent = `${item.srcW}×${item.srcH} → ${item.outW}×${item.outH} · ${fmtBytes(item.blob.size)}`;
        else if (item.status === 'processing') meta.textContent = 'Processing…';
        else if (item.status === 'queued') meta.textContent = item.url ? 'Updating…' : 'Waiting…';
        else meta.textContent = item.error;

        if (item === viewerItem) syncViewer();
    }

    /** Update the file-name label only (cheap; safe to call while the name is being edited). */
    function renderName(item) {
        const li = item.el;
        if (!li) return;
        const base = baseFor(item);
        const ext = '.' + extFor(item);
        const full = base + ext;
        li.querySelector('.name-text').textContent = base;
        li.querySelectorAll('.name-ext').forEach(s => {
            s.textContent = ext;
        });
        const btn = li.querySelector('.name-btn');
        btn.classList.toggle('custom', !!item.customBase);
        btn.title = `${full}\nOriginal: ${item.name}\nClick to rename`;
        btn.setAttribute('aria-label', `Rename ${full}`);
        li.querySelector('.dl').setAttribute('aria-label', `Download ${full}`);
    }

    function startRename(item) {
        const li = item.el;
        if (!li || li.classList.contains('editing')) return;
        const input = li.querySelector('.name-input');
        input.value = baseFor(item);
        input.placeholder = autoBase(item); // clearing the field goes back to this
        li.classList.add('editing');
        input.focus();
        input.select();
    }

    function finishRename(item, commit) {
        const li = item.el;
        if (!li || !li.classList.contains('editing')) return;
        li.classList.remove('editing');
        if (commit) setCustomName(item, li.querySelector('.name-input').value);
        renderName(item);
        if (item === viewerItem) syncViewer();
    }

    function removeItem(item) {
        const idx = items.indexOf(item);
        if (idx === -1) return;
        items.splice(idx, 1);
        if (item.url) URL.revokeObjectURL(item.url);
        item.el?.remove();
        if (item === viewerItem) closeViewer();
        refreshAllNames(); // {n} shifts for the images after this one
        refreshChrome();
    }

    el.clearBtn.addEventListener('click', () => {
        generation++;
        for (const item of items)
            if (item.url) URL.revokeObjectURL(item.url);
        items.length = 0;
        el.grid.innerHTML = '';
        syncPatternPreview();
        refreshChrome();
    });

    function refreshChrome() {
        const total = items.length;
        const done = items.filter(i => i.status === 'done').length;
        const failed = items.filter(i => i.status === 'error').length;
        const pending = total - done - failed;

        el.toolbar.hidden = total === 0;
        el.drop.classList.toggle('compact', total > 0);
        el.dropTitle.textContent = total ? 'Add more images' : 'Drop images here or click to browse';
        el.dropSub.textContent = total ?
            'Drop, click to browse or paste. New images use the current settings.' :
            'Select as many as you like (100+ is fine). JPG, PNG, WebP, GIF, SVG, BMP. You can also paste with Ctrl / ⌘ + V.';

        const pct = total ? ((done + failed) / total) * 100 : 0;
        el.bar.firstElementChild.style.width = pct + '%';
        el.bar.classList.toggle('done', total > 0 && pending === 0);

        let text = `${total} image${total === 1 ? '' : 's'}`;
        let sub = pending ? ` · ${done + failed} of ${total} processed` : ` · ${done} ready`;
        if (failed) sub += ` · ${failed} failed`;
        el.statsText.innerHTML = '';
        el.statsText.append(text);
        const span = document.createElement('span');
        span.className = 'muted';
        span.textContent = sub;
        el.statsText.append(span);

        el.zipBtn.disabled = pending > 0 || done === 0 || zipping;
        el.zipLabel.textContent = zipping ? 'Building ZIP…' : pending > 0 ? 'Processing…' : `Download all (ZIP)`;
    }

    /* ======================================================================
     * Viewer
     * ==================================================================== */
    let viewerItem = null,
        viewerOrigUrl = null;

    function openViewer(item) {
        viewerItem = item;
        viewerOrigUrl = URL.createObjectURL(item.file);
        el.vTitle.textContent = item.name;
        el.vOrig.src = viewerOrigUrl;
        el.vOrigMeta.textContent = item.srcW ? `${item.srcW}×${item.srcH} · ${fmtBytes(item.file.size)}` : fmtBytes(item.file.size);
        el.vOutMeta.textContent = '';
        syncViewer();
        if (typeof el.viewer.showModal === 'function') el.viewer.showModal();
        else el.viewer.setAttribute('open', '');
    }

    /** Keep the open viewer in step with its item (re-render finished, renamed, format changed…). */
    function syncViewer() {
        const item = viewerItem;
        if (!item) return;
        if (item.url) {
            if (el.vOut.src !== item.url) el.vOut.src = item.url;
            el.vOutMeta.textContent = item.blob ? `${item.outW}×${item.outH} · ${fmtBytes(item.blob.size)}` : '';
        }
        el.vExt.textContent = '.' + extFor(item);
        el.vName.placeholder = autoBase(item);
        if (document.activeElement !== el.vName) el.vName.value = baseFor(item);
        el.vName.setAttribute('aria-label', `File name for ${item.name}`);
        el.vDownload.disabled = item.status !== 'done';
    }

    // Rename from the viewer: applied live, so the card updates as you type.
    el.vName.addEventListener('input', () => {
        if (!viewerItem) return;
        setCustomName(viewerItem, el.vName.value);
        renderName(viewerItem);
    });
    el.vName.addEventListener('blur', syncViewer); // show the cleaned-up name
    el.vName.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && viewerItem) {
            e.preventDefault();
            downloadItem(viewerItem);
        }
    });

    function closeViewer() {
        if (el.viewer.open) {
            if (typeof el.viewer.close === 'function') el.viewer.close();
            else el.viewer.removeAttribute('open');
        }
    }
    el.viewer.addEventListener('close', () => {
        if (viewerOrigUrl) URL.revokeObjectURL(viewerOrigUrl);
        viewerOrigUrl = null;
        viewerItem = null;
        el.vOrig.removeAttribute('src');
        el.vOut.removeAttribute('src');
    });
    el.vClose.addEventListener('click', closeViewer);
    el.viewer.addEventListener('click', (e) => {
        if (e.target === el.viewer) closeViewer();
    });
    el.vDownload.addEventListener('click', () => {
        if (viewerItem) downloadItem(viewerItem);
    });

    /* ======================================================================
     * Downloads
     * When hosted as a Claude artifact, saves go through the platform's
     * downloads capability; opened as a plain file, a normal <a download> is used.
     * ==================================================================== */
    let hostDownloads; // undefined = not resolved yet, null = not available
    const hostDownloadsReady = (async () => {
        try {
            if (window.claude && typeof window.claude.use === 'function') {
                hostDownloads = await window.claude.use('downloads');
            } else hostDownloads = null;
        } catch {
            hostDownloads = null;
        }
        return hostDownloads;
    })();

    async function saveFile(blob, filename) {
        const host = hostDownloads === undefined && window.claude ? await hostDownloadsReady : hostDownloads;
        if (host) {
            try {
                await host.save({
                    filename,
                    data: blob
                });
                return true;
            } catch (err) {
                if (err && err.code === 'declined') return false;
                if (err && err.code === 'rate_limited') {
                    toast('A save prompt is already open');
                    return false;
                }
                // anything else: fall through to a regular browser download
            }
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        return true;
    }

    function downloadItem(item) {
        if (item.status !== 'done' || !item.blob) return;
        saveFile(item.blob, fileNameFor(item));
    }

    /* ---------- Minimal ZIP writer (STORE, no compression; images are already compressed) ---------- */
    const CRC_TABLE = (() => {
        const t = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
            t[n] = c >>> 0;
        }
        return t;
    })();

    function crc32(bytes) {
        let c = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
        return (c ^ 0xFFFFFFFF) >>> 0;
    }

    async function buildZip(entries) {
        const enc = new TextEncoder();
        const now = new Date();
        const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
        const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
        const chunks = [],
            central = [];
        let offset = 0;

        for (const {
                name,
                blob
            } of entries) {
            const data = new Uint8Array(await blob.arrayBuffer());
            const nameBytes = enc.encode(name);
            const crc = crc32(data);

            const local = new DataView(new ArrayBuffer(30));
            local.setUint32(0, 0x04034b50, true);
            local.setUint16(4, 20, true); // version needed
            local.setUint16(6, 0x0800, true); // UTF-8 names
            local.setUint16(8, 0, true); // method: store
            local.setUint16(10, dosTime, true);
            local.setUint16(12, dosDate, true);
            local.setUint32(14, crc, true);
            local.setUint32(18, data.length, true);
            local.setUint32(22, data.length, true);
            local.setUint16(26, nameBytes.length, true);
            local.setUint16(28, 0, true);
            chunks.push(local, nameBytes, data);

            const cd = new DataView(new ArrayBuffer(46));
            cd.setUint32(0, 0x02014b50, true);
            cd.setUint16(4, 20, true); // version made by
            cd.setUint16(6, 20, true); // version needed
            cd.setUint16(8, 0x0800, true);
            cd.setUint16(10, 0, true);
            cd.setUint16(12, dosTime, true);
            cd.setUint16(14, dosDate, true);
            cd.setUint32(16, crc, true);
            cd.setUint32(20, data.length, true);
            cd.setUint32(24, data.length, true);
            cd.setUint16(28, nameBytes.length, true);
            // extra len, comment len, disk no, internal attrs = 0
            cd.setUint32(38, 0, true); // external attrs
            cd.setUint32(42, offset, true); // local header offset
            central.push(cd, nameBytes);

            offset += 30 + nameBytes.length + data.length;
        }

        const cdSize = central.reduce((s, c) => s + c.byteLength, 0);
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true);
        end.setUint16(8, entries.length, true);
        end.setUint16(10, entries.length, true);
        end.setUint32(12, cdSize, true);
        end.setUint32(16, offset, true);
        return new Blob([...chunks, ...central, end], {
            type: 'application/zip'
        });
    }

    let zipping = false;
    el.zipBtn.addEventListener('click', async () => {
        const ready = items.filter(i => i.status === 'done' && i.blob);
        if (!ready.length || zipping) return;
        zipping = true;
        refreshChrome();
        try {
            const used = new Map();
            const entries = ready.map(i => {
                let name = fileNameFor(i);
                const count = used.get(name.toLowerCase()) || 0;
                used.set(name.toLowerCase(), count + 1);
                if (count) name = name.replace(/(\.[^.]+)$/, `-${count + 1}$1`);
                return {
                    name,
                    blob: i.blob
                };
            });
            const zip = await buildZip(entries);
            const s = ready[0];
            await saveFile(zip, `images-${s.outW}x${s.outH}-${ready.length}.zip`);
        } catch (err) {
            console.error(err);
            toast('Could not build the ZIP file');
        } finally {
            zipping = false;
            refreshChrome();
        }
    });

    /* ======================================================================
     * Utilities
     * ==================================================================== */
    function fmtBytes(b) {
        if (b < 1024) return b + ' B';
        if (b < 1024 * 1024) return (b / 1024).toFixed(b < 10240 ? 1 : 0) + ' KB';
        return (b / 1024 / 1024).toFixed(1) + ' MB';
    }

    let toastTimer = 0;

    function toast(msg) {
        el.toast.textContent = msg;
        el.toast.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2800);
    }

    // Expose a tiny hook for automated testing
    window.__resizer = {
        items,
        get settings() {
            return settings;
        },
        buildZip,
        fileNameFor
    };

    syncUI();
    refreshChrome();
})();