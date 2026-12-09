// magic-mobile.js — Mobile version (portrait). Ảnh lấy từ photos.json, màn kết là collage ảnh
(() => {
    const MUSIC_URL = "./In Love.mp3";
    const MUSIC_START = 20; // seconds: song starts (and loops back) at 0:20
    let bgMusic = null;

    let photoFiles     = [];
    let photoTextures  = [];
    let photoDelays    = [];
    let galleryDelay   = 999999;
    let photoPositions = [];
    let photoRevealed    = [];
    let photoEmergePos   = [];
    let photoRevealTimes = [];
    let galleryTriggered = false;

    const MAX_PHOTOS = 12;
    const CLOUD_COUNT = 20;
    let sphereExpanded = false, rotMult = 1.0;
    let finaleStarted = false, finalePhaseStart = 0;
    let cloudStarted = false, cloudStartTime = 0;

    // Ảnh cho màn kết: particles ghép thành collage từ các ảnh này (thứ tự trái → phải).
    // Ảnh nào không có trong photos.json sẽ được thay bằng ảnh ngẫu nhiên khác.
    const FINALE_PHOTOS = ["photos/2.jpg", "photos/8.jpeg", "photos/14.jpeg", "photos/6.jpeg", "photos/13.jpeg"];
    const FINALE_COUNT  = 5;
    const PHOTO_H       = 7;     // chiều cao khung ảnh 3D (trước khi scale)
    const PHOTO_TEX_MAX = 768;   // thu nhỏ ảnh gốc 2048px → tiết kiệm VRAM
    let finalePhotos = [];
    let photoAspects = [];

    let heartFiles = [];   // nguồn ảnh cho gallery particles — collage dựng trong buildGalleryTargets()
    function getGalleryImageCount() { return Math.max(1, heartFiles.length); }

    // ── Photo loading ──────────────────────────────────────────────
    function loadImage(url) {
        return new Promise((res, rej) => {
            const im = new Image(); im.crossOrigin = "anonymous";
            im.onload  = () => res(im);
            im.onerror = () => rej(new Error("Failed: " + url));
            im.src = url;
        });
    }

    const normPath = p => decodeURIComponent(String(p)).replace(/^\.?\//, "");

    async function fetchPhotoList() {
        for (const src of ["photos.json", "api/photos"]) {
            try {
                const res = await fetch(src, { cache: "no-store" });
                if (!res.ok) continue;
                const list = await res.json();
                if (Array.isArray(list) && list.length) return list.map(normPath);
            } catch (_) { /* thử nguồn tiếp theo */ }
        }
        console.warn("[Photos] Không tìm thấy ảnh — kiểm tra photos.json");
        return [];
    }

    // Tải ảnh → thu nhỏ → texture; khung 3D lấy đúng tỉ lệ ảnh khi tải xong
    function loadPhotoTexture(url, i) {
        loadImage(url).then(img => {
            const s = Math.min(1, PHOTO_TEX_MAX / Math.max(img.naturalWidth, img.naturalHeight));
            const c = document.createElement("canvas");
            c.width  = Math.round(img.naturalWidth * s);
            c.height = Math.round(img.naturalHeight * s);
            c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
            const tex = new THREE.CanvasTexture(c);
            tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false;
            photoTextures[i] = tex;
            photoAspects[i]  = c.width / c.height;
            applyPhoto(i);
        }).catch(e => console.warn("[Photos]", e.message));
    }

    function applyPhoto(i) {
        const mesh = photoMeshes[i]; if (!mesh) return;
        const bH = PHOTO_H, bW = bH * (photoAspects[i] || 3 / 4);
        mesh.geometry.dispose(); mesh.geometry = new THREE.PlaneGeometry(bW, bH);
        const border = mesh.children[0];
        if (border) { border.geometry.dispose(); border.geometry = new THREE.PlaneGeometry(bW + 1, bH + 1); }
        if (photoTextures[i]) {
            mesh.material.map = photoTextures[i];
            mesh.material.color.set(0xffffff);
            mesh.material.needsUpdate = true;
        }
    }

    // Màn kết: ghép ảnh thành collage (ô bo góc, nền trong suốt) → particles chỉ tụ vào các ô ảnh.
    // Màn ngang: 1 hàng; màn dọc: lưới 2 cột.
    async function buildFinaleCollage(urls, aspect) {
        const imgs = (await Promise.all(urls.map(u => loadImage(u).catch(() => null)))).filter(Boolean);
        if (!imgs.length) throw new Error("Không tải được ảnh nào cho màn kết");
        const landscape = aspect >= 1;
        const n    = Math.min(landscape ? 5 : 4, imgs.length);
        const cols = landscape ? n : Math.min(2, n);
        const rows = Math.ceil(n / cols);
        const tileW = 300, tileH = 400, gap = 36, rad = 28;
        const c = document.createElement("canvas");
        c.width  = cols * tileW + (cols - 1) * gap;
        c.height = rows * tileH + (rows - 1) * gap;
        const ctx = c.getContext("2d");
        for (let i = 0; i < n; i++) {
            const img = imgs[i], row = (i / cols) | 0, col = i % cols;
            const inRow = Math.min(cols, n - row * cols);              // căn giữa hàng thiếu ảnh
            const x = col * (tileW + gap) + (cols - inRow) * (tileW + gap) / 2;
            const y = row * (tileH + gap);
            const s  = Math.max(tileW / img.naturalWidth, tileH / img.naturalHeight); // object-fit: cover
            const sw = tileW / s, sh = tileH / s;
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(x + rad, y);
            ctx.arcTo(x + tileW, y, x + tileW, y + tileH, rad);
            ctx.arcTo(x + tileW, y + tileH, x, y + tileH, rad);
            ctx.arcTo(x, y + tileH, x, y, rad);
            ctx.arcTo(x, y, x + tileW, y, rad);
            ctx.closePath(); ctx.clip();
            ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, tileW, tileH);
            ctx.restore();
        }
        return c;
    }

    // ── Glow textures ──────────────────────────────────────────────
    function makeGlowTex(r, g, b) {
        const c = document.createElement("canvas"); c.width = c.height = 128;
        const ctx = c.getContext("2d"), cx = 64;
        const grd = ctx.createRadialGradient(cx, cx, 0, cx, cx, 50);
        grd.addColorStop(0,    "rgba(255,255,255,1)");
        grd.addColorStop(0.12, `rgba(${r},${g},${b},1)`);
        grd.addColorStop(0.5,  `rgba(${r},${g},${b},0.7)`);
        grd.addColorStop(1,    `rgba(${r},${g},${b},0)`);
        ctx.fillStyle = grd; ctx.fillRect(0, 0, 128, 128);
        return new THREE.CanvasTexture(c);
    }

    const TEX = {
        blue  : makeGlowTex(30,  130, 255),
        cyan  : makeGlowTex(0,   210, 255),
        ice   : makeGlowTex(160, 220, 255),
        white : makeGlowTex(255, 255, 255),
    };

    // ── Config (mobile-tuned) ──────────────────────────────────────
    const CFG = {
        sphereCount  : 2000,
        sphereRadius : 52,
        innerCount   : 400,
        innerRadius  : 27,
        rings: [
            { r:75, tube:3.5, count:350, tiltX: 7,  tiltZ:  0, tex:"cyan", hexColor:0x00CCFF, speed:0.0022 },
            { r:86, tube:2.5, count:300, tiltX:44,  tiltZ: 14, tex:"blue", hexColor:0x0088FF, speed:0.0048 },
            { r:66, tube:2.8, count:280, tiltX:-27, tiltZ: -9, tex:"ice",  hexColor:0xAADDFF, speed:0.0068 },
        ],
        galleryCount   : 300000,
        gallerySize    : 0.8,
        galleryZJitter : 1,
        revealStepMs   : 500,
        alphaThreshold : 8,
        pixelStep      : 2,
        pad            : 6,
        galleryY       : 0,
        gallerySpacing : 20,
        galleryScale   : 0.04,
    };

    // ── Scene state ────────────────────────────────────────────────
    let scene, photoScene, camera, renderer;
    let groupSphere, groupInner;
    const groupRings = [];
    let groupGallery = null;
    let gyroGroup = null;
    let photoMeshes  = [];
    let msgMesh, mc, mCtx, mTex;
    let msgWriteStart = -1, msgTextX = 0, msgTextW = 0;
    let subMsgMesh = null, subMsgW = 80;

    let state     = "SPHERE";
    let started   = false;
    let startTime = 0;

    let galleryReady = false, galleryRevealCount = 0;
    let galleryTimer = null, galleryBuilding = false, msgShown = false;
    let gallerySequenceDone = false;

    // Gyroscope
    let rawGamma = 0, rawBeta = 0, gyroGamma = 0, gyroBeta = 0;

    // ── Helpers ────────────────────────────────────────────────────
    function shuffle(arr) {
        for (let i = arr.length - 1; i > 0; i--) {
            const j = (Math.random() * (i + 1)) | 0;
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
    }

    // Grid 3-4-5 cho portrait mobile + cloud positions ngoài quả cầu
    function computePhotoPositions(n) {
        const layout   = [3, 4, 5];
        const xGap     = 14, yGap = 20, z = -40;
        const positions = [];
        let idx = 0;
        layout.forEach((count, row) => {
            const y = (layout.length - 1) / 2 * yGap - row * yGap;
            for (let col = 0; col < count && idx < MAX_PHOTOS; col++, idx++) {
                const x = (col - (count - 1) / 2) * xGap;
                positions.push(new THREE.Vector3(x, y, z));
            }
        });
        while (positions.length < Math.min(n, MAX_PHOTOS)) positions.push(new THREE.Vector3(0, 0, z));
        for (let i = positions.length; i < n; i++) {
            const phi   = Math.acos(2 * Math.random() - 1);
            const theta = Math.random() * Math.PI * 2;
            const r     = 90 + Math.random() * 40;
            positions.push(new THREE.Vector3(
                r * Math.sin(phi) * Math.cos(theta),
                r * Math.cos(phi) * 0.65,
                r * Math.sin(phi) * Math.sin(theta)
            ));
        }
        return positions;
    }

    // ── Image → points (gallery) ───────────────────────────────────
    function cropAlphaBounds(img, alphaThreshold, pad, pixelStep) {
        const c = document.createElement("canvas");
        const ctx = c.getContext("2d", { willReadFrequently: true });
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        ctx.drawImage(img, 0, 0);
        const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
        let minX = width, minY = height, maxX = -1, maxY = -1;
        for (let y = 0; y < height; y += pixelStep)
            for (let x = 0; x < width; x += pixelStep)
                if (data[(y * width + x) * 4 + 3] > alphaThreshold) {
                    if (x < minX) minX = x; if (y < minY) minY = y;
                    if (x > maxX) maxX = x; if (y > maxY) maxY = y;
                }
        if (maxX < 0) return { data, width, height };
        minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
        maxX = Math.min(width - 1, maxX + pad); maxY = Math.min(height - 1, maxY + pad);
        const w = maxX - minX + 1, h = maxY - minY + 1;
        const out = document.createElement("canvas"); out.width = w; out.height = h;
        const octx = out.getContext("2d", { willReadFrequently: true });
        octx.drawImage(c, minX, minY, w, h, 0, 0, w, h);
        const id = octx.getImageData(0, 0, w, h);
        return { data: id.data, width: w, height: h };
    }

    async function imageToPointTargets(src, count, cx, cy) {
        // src: URL ảnh hoặc canvas (collage)
        const img = typeof src === "string" ? await loadImage(src) : src;

        // Mobile: resize nhỏ hơn để tiết kiệm bộ nhớ
        const MAX_DIM = 1200;
        const origW = img.naturalWidth || img.width, origH = img.naturalHeight || img.height;
        const rs  = Math.min(MAX_DIM / origW, MAX_DIM / origH, 1);
        const rw  = Math.round(origW * rs), rh = Math.round(origH * rs);
        const rc  = document.createElement("canvas");
        rc.width = rw; rc.height = rh;
        const rctx = rc.getContext("2d", { willReadFrequently: true });
        rctx.drawImage(img, 0, 0, rw, rh);
        const { data } = rctx.getImageData(0, 0, rw, rh);

        const SCREEN_H = 2 * Math.tan(Math.PI / 6) * 130;
        const SCREEN_W = SCREEN_H * (camera ? camera.aspect : 9 / 16);

        const pts = [];
        let minX = rw, maxX = 0, minY = rh, maxY = 0, sumX = 0, sumY = 0;
        for (let y = 0; y < rh; y += CFG.pixelStep)
            for (let x = 0; x < rw; x += CFG.pixelStep)
                if (data[(y * rw + x) * 4 + 3] > CFG.alphaThreshold) {
                    pts.push([x, y]);
                    sumX += x; sumY += y;
                    if (x < minX) minX = x; if (x > maxX) maxX = x;
                    if (y < minY) minY = y; if (y > maxY) maxY = y;
                }

        const useFallback = pts.length < 50;
        const centX = useFallback ? rw / 2 : sumX / pts.length;
        const centY = useFallback ? rh / 2 : sumY / pts.length;
        const cw = useFallback ? rw : Math.max(maxX - minX, 1);
        const ch = useFallback ? rh : Math.max(maxY - minY, 1);
        // Portrait image → fill 70% màn hình portrait
        const adjScale = Math.min((SCREEN_H * 0.50) / ch, (SCREEN_W * 0.70) / cw);

        const targets = new Float32Array(count * 3), colors = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            let px, py;
            if (useFallback) { px = Math.random() * rw; py = Math.random() * rh; }
            else { const p = pts[(Math.random() * pts.length) | 0]; px = p[0]; py = p[1]; }
            targets[i*3]   = (px - centX) * adjScale + cx;
            targets[i*3+1] = (centY - py) * adjScale + cy;
            targets[i*3+2] = (Math.random() - 0.5) * CFG.galleryZJitter;
            const di = (Math.floor(py) * rw + Math.floor(px)) * 4;
            colors[i*3] = data[di]/255; colors[i*3+1] = data[di+1]/255; colors[i*3+2] = data[di+2]/255;
        }
        return { targets, colors };
    }

    function randomCloud(count, spread = 120) {
        const arr = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            const phi = Math.acos(2 * Math.random() - 1), lam = 2 * Math.PI * Math.random();
            const rad = spread * Math.cbrt(Math.random());
            arr[i*3]   = rad * Math.sin(phi) * Math.cos(lam);
            arr[i*3+1] = rad * Math.sin(phi) * Math.sin(lam);
            arr[i*3+2] = rad * Math.cos(phi);
        }
        return arr;
    }

    // ── Three.js helpers ───────────────────────────────────────────
    const getContainer = () => document.getElementById("canvas-container");

    function resizeToContainer() {
        const c = getContainer(); if (!c || !renderer || !camera) return;
        const w = c.clientWidth || window.innerWidth, h = c.clientHeight || window.innerHeight;
        renderer.setSize(w, h, true); camera.aspect = w / h; camera.updateProjectionMatrix();
    }

    function fibonacciSphere(count, radius) {
        const arr = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            const phi   = Math.acos(1 - 2 * (i + 0.5) / count);
            const theta = Math.PI * (1 + Math.sqrt(5)) * i;
            const rVar  = radius * (0.90 + Math.random() * 0.14);
            arr[i*3]   = rVar * Math.sin(phi) * Math.cos(theta);
            arr[i*3+1] = rVar * Math.cos(phi);
            arr[i*3+2] = rVar * Math.sin(phi) * Math.sin(theta);
        }
        return arr;
    }

    function blueColor() {
        const t = Math.random();
        if (t < 0.35) return [0.0,  0.78 + Math.random()*0.22, 1.0];
        if (t < 0.65) return [0.1 + Math.random()*0.15, 0.45 + Math.random()*0.35, 1.0];
        return [0.65 + Math.random()*0.35, 0.88 + Math.random()*0.12, 1.0];
    }

    function makePointCloud(count, sphereT, tex, size) {
        const pos   = new Float32Array(count * 3); pos.set(sphereT.subarray(0, count * 3));
        const col   = new Float32Array(count * 3);
        const base  = new Float32Array(count * 3);
        const phase = new Float32Array(count);
        for (let i = 0; i < count; i++) {
            const c = blueColor();
            col[i*3] = base[i*3] = c[0]; col[i*3+1] = base[i*3+1] = c[1]; col[i*3+2] = base[i*3+2] = c[2];
            phase[i] = Math.random() * Math.PI * 2;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
        geo.setAttribute("color",    new THREE.BufferAttribute(col, 3));
        geo.userData = { sphere: sphereT, base, phase };
        const mat = new THREE.PointsMaterial({
            size, map: tex, transparent: true, opacity: 1.0,
            vertexColors: true, blending: THREE.AdditiveBlending,
            depthWrite: false, sizeAttenuation: true,
        });
        return new THREE.Points(geo, mat);
    }

    function makeRing(def) {
        const count = def.count;
        const pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
        const sphereT = new Float32Array(count * 3), phase = new Float32Array(count);
        const baseC   = new THREE.Color(def.hexColor);
        for (let i = 0; i < count; i++) {
            const theta = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.1;
            const phi   = Math.random() * Math.PI * 2;
            const x = (def.r + def.tube * Math.cos(phi)) * Math.cos(theta);
            const y = def.tube * Math.sin(phi);
            const z = (def.r + def.tube * Math.cos(phi)) * Math.sin(theta);
            sphereT[i*3] = pos[i*3] = x; sphereT[i*3+1] = pos[i*3+1] = y; sphereT[i*3+2] = pos[i*3+2] = z;
            const b = 0.65 + Math.random() * 0.35;
            col[i*3] = baseC.r*b; col[i*3+1] = baseC.g*b; col[i*3+2] = baseC.b*b;
            phase[i] = Math.random() * Math.PI * 2;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
        geo.setAttribute("color",    new THREE.BufferAttribute(col, 3));
        geo.userData = { sphere: sphereT, phase, speed: def.speed, baseR: baseC.r, baseG: baseC.g, baseB: baseC.b };
        const mat = new THREE.PointsMaterial({
            size: 2.2, map: TEX[def.tex], transparent: true, opacity: 1.0,
            vertexColors: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
        });
        const ring = new THREE.Points(geo, mat);
        ring.rotation.x = def.tiltX * Math.PI / 180;
        ring.rotation.z = def.tiltZ * Math.PI / 180;
        return ring;
    }

    function morph(group, key, speed = 0.07) {
        const pos = group.geometry.attributes.position.array;
        const t   = group.geometry.userData[key];
        if (!t) return;
        for (let i = 0; i < pos.length; i++) pos[i] += (t[i] - pos[i]) * speed;
        group.geometry.attributes.position.needsUpdate = true;
    }

    // ── Init ───────────────────────────────────────────────────────
    async function init3D() {
        const container = getContainer(); if (!container) return;
        scene = new THREE.Scene();
        scene.fog = new THREE.FogExp2(0x000510, 0.0015);
        photoScene = new THREE.Scene();

        const w = container.clientWidth  || window.innerWidth;
        const h = container.clientHeight || window.innerHeight;
        camera = new THREE.PerspectiveCamera(60, w/h, 0.1, 1400);
        camera.position.z = 130;

        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5)); // mobile: giới hạn 1.5x DPI
        renderer.setSize(w, h, true);
        Object.assign(renderer.domElement.style, { width:"100%", height:"100%", display:"block" });
        container.appendChild(renderer.domElement);

        groupSphere = makePointCloud(CFG.sphereCount, fibonacciSphere(CFG.sphereCount, CFG.sphereRadius), TEX.blue, 2.2);
        groupInner  = makePointCloud(CFG.innerCount,  fibonacciSphere(CFG.innerCount,  CFG.innerRadius),  TEX.cyan, 1.5);

        gyroGroup = new THREE.Group();
        gyroGroup.add(groupSphere);
        gyroGroup.add(groupInner);
        CFG.rings.forEach(def => { const r = makeRing(def); groupRings.push(r); gyroGroup.add(r); });
        scene.add(gyroGroup);

        const borderMat = new THREE.MeshBasicMaterial({ color: 0x0099FF });
        // Texture + tỉ lệ khung được gán trong applyPhoto() khi ảnh tải xong
        photoFiles.forEach((_, i) => {
            const mesh   = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
                                           new THREE.MeshBasicMaterial({ color: 0x0a1a33, side: THREE.DoubleSide }));
            const border = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), borderMat);
            border.position.z = -0.1; mesh.add(border);
            mesh.visible = false; mesh.scale.set(0, 0, 0);
            photoScene.add(mesh); photoMeshes.push(mesh);
            applyPhoto(i);
        });

        // "For Lan Vi" text
        mc = document.createElement("canvas"); mc.width = 1024; mc.height = 256;
        mCtx = mc.getContext("2d");
        mCtx.clearRect(0, 0, 1024, 256);
        await document.fonts.load('700 120px "Dancing Script"');
        mCtx.font = '700 120px "Dancing Script", cursive'; mCtx.textAlign = "center";
        const _m = mCtx.measureText("Cảm ơn Lan Vi");
        msgTextX = Math.round(512 - _m.width / 2) - 8;
        msgTextW = Math.round(_m.width) + 16;
        mTex = new THREE.CanvasTexture(mc);
        const mMat = new THREE.MeshBasicMaterial({ map: mTex, transparent: true, blending: THREE.AdditiveBlending });
        msgMesh = new THREE.Mesh(new THREE.PlaneGeometry(70, 70 * 0.22), mMat);
        msgMesh.position.set(0, -48, 0); msgMesh.visible = false;
        scene.add(msgMesh);

        // Subtitle nhiều dòng dưới "Cảm ơn Lan Vi" — canvas co theo dòng dài nhất
        await document.fonts.load('700 50px "Dancing Script"');
        const SUB_LINES = [
            "vì đã xuất hiện.",
            "Mong rằng những chấm sáng phía trước",
            "sẽ là những điều chúng ta cùng nhau tạo nên. ♡",
        ];
        const SUB_FONT = '700 50px "Dancing Script", cursive';
        const SUB_LH = 72, SUB_PAD = 30, SUB_U = 78 / 1024;   // px/dòng, lề, world-unit/px
        const subMc = document.createElement("canvas");
        const subCtx = subMc.getContext("2d");
        subCtx.font = SUB_FONT;
        const subMaxW = Math.max(...SUB_LINES.map(l => subCtx.measureText(l).width));
        subMc.width  = Math.ceil(subMaxW + SUB_PAD * 2);
        subMc.height = SUB_LH * SUB_LINES.length + SUB_PAD * 2;
        subCtx.font = SUB_FONT;   // đổi kích thước canvas sẽ reset context
        subCtx.textAlign = "center"; subCtx.textBaseline = "middle";
        subCtx.fillStyle = "#88CCFF"; subCtx.shadowColor = "#00AAFF"; subCtx.shadowBlur = 20;
        SUB_LINES.forEach((l, k) => subCtx.fillText(l, subMc.width / 2, SUB_PAD + SUB_LH * (k + 0.5)));
        const subTex = new THREE.CanvasTexture(subMc);
        const subMat = new THREE.MeshBasicMaterial({ map: subTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending });
        subMsgW = subMc.width * SUB_U;
        subMsgMesh = new THREE.Mesh(new THREE.PlaneGeometry(subMsgW, subMc.height * SUB_U), subMat);
        // dòng đầu nằm ngay dưới "Cảm ơn Lan Vi"; các dòng sau xuống dần
        const firstLineOffset = (subMc.height / 2 - (SUB_PAD + SUB_LH / 2)) * SUB_U;
        subMsgMesh.position.set(0, -54 - firstLineOffset, 0); subMsgMesh.visible = false;
        scene.add(subMsgMesh);

        createGalleryPoints();
        buildGalleryTargets();

        resizeToContainer();
        animate();
    }

    // ── Chuyển cảnh: quả cầu → collage ─────────────────────────────
    // Hạt của collage xuất phát đúng tại các chấm sáng của quả cầu, bung ra (vẫn xoay theo đà),
    // rồi bay về ảnh từ giữa ra ngoài, màu chuyển dần từ xanh sang màu ảnh.
    const FINALE_MS   = 4500;                                    // ảnh bị hút vào + quả cầu co lại
    const ASSEMBLY    = { burst: 0.2, spread: 1.3, travel: 1.9 }; // giây
    const ASSEMBLY_MS = (ASSEMBLY.burst + ASSEMBLY.spread + ASSEMBLY.travel) * 1000;
    // Hạt giữ màu xanh khi bay + khi đã ghép thành khung; sau đó màu ảnh mới loang dần từ giữa ra
    const COLORING    = { hold: 0.5, spread: 1.0, fade: 1.6 };   // giây, tính từ lúc ghép xong
    const REVEAL_MS   = ASSEMBLY_MS + (COLORING.hold + COLORING.spread + COLORING.fade) * 1000;
    const SPHERE_FADE_MS = 1100;
    let galleryTriggerTime = 0, assemblyStart = -1, assemblyDone = false, lastFrameMs = 0;

    const easeInOutCubic = x => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    const easeOutCubic   = x => 1 - Math.pow(1 - x, 3);

    // Vị trí (toạ độ thế giới) + màu hiện tại của mọi chấm sáng trên quả cầu và các vòng
    function sampleSpherePoints() {
        const groups = [groupSphere, groupInner, ...groupRings];
        scene.updateMatrixWorld(true);
        let total = 0; groups.forEach(g => total += g.geometry.attributes.position.count);
        const P = new Float32Array(total * 3), C = new Float32Array(total * 3), v = new THREE.Vector3();
        let o = 0;
        groups.forEach(g => {
            const pa = g.geometry.attributes.position.array, ca = g.geometry.attributes.color.array;
            for (let k = 0; k < pa.length; k += 3, o += 3) {
                v.set(pa[k], pa[k+1], pa[k+2]).applyMatrix4(g.matrixWorld);
                P[o] = v.x; P[o+1] = v.y; P[o+2] = v.z;
                C[o] = ca[k]; C[o+1] = ca[k+1]; C[o+2] = ca[k+2];
            }
        });
        return { P, C, total };
    }

    function seedGalleryFromSphere() {
        const g = groupGallery.geometry, u = g.userData;
        const pos = g.attributes.position.array, col = g.attributes.color.array;
        const { P, C, total } = sampleSpherePoints();
        for (let i = 0, i3 = 0; i < CFG.galleryCount; i++, i3 += 3) {
            const j = ((Math.random() * total) | 0) * 3;
            pos[i3]   = P[j]   + (Math.random() - 0.5) * 1.6;
            pos[i3+1] = P[j+1] + (Math.random() - 0.5) * 1.6;
            pos[i3+2] = P[j+2] + (Math.random() - 0.5) * 1.6;
            col[i3]   = Math.min(1, C[j]   * 1.3 + 0.08);
            col[i3+1] = Math.min(1, C[j+1] * 1.3 + 0.08);
            col[i3+2] = Math.min(1, C[j+2] * 1.3 + 0.08);
        }
        u.startPos.set(pos); u.startCol.set(col);
        g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true;
        assemblyStart = -1; assemblyDone = false;
    }

    // Bắt đầu ghép ảnh (khi collage đã sẵn sàng): hạt gần tâm ảnh bay trước
    function beginAssembly() {
        const u = groupGallery.geometry.userData, F = u.finalTargets, D = u.delay;
        let maxR = 1e-6;
        for (let i = 0, i3 = 0; i < CFG.galleryCount; i++, i3 += 3) maxR = Math.max(maxR, F[i3] * F[i3] + F[i3+1] * F[i3+1]);
        maxR = Math.sqrt(maxR);
        for (let i = 0, i3 = 0; i < CFG.galleryCount; i++, i3 += 3)
            D[i] = 0.6 * Math.sqrt(F[i3] * F[i3] + F[i3+1] * F[i3+1]) / maxR + 0.4 * Math.random();
        assemblyStart = Date.now(); assemblyDone = false;
    }

    function triggerGallery() {
        if (galleryTriggered) return;
        galleryTriggered = true;
        state = "GALLERY";
        galleryTriggerTime = Date.now();
        msgMesh.visible = false; msgShown = false; msgWriteStart = -1;
        stopGallerySequence(); galleryRevealCount = 0;
        [groupSphere, groupInner, ...groupRings].forEach(g => g.userData.trigScale = g.scale.x);
        if (groupGallery?.geometry) seedGalleryFromSphere();
    }

    // ── Gallery ────────────────────────────────────────────────────
    function createGalleryPoints() {
        const count   = CFG.galleryCount;
        const scatter = randomCloud(count, 140);
        const pos = new Float32Array(count * 3); pos.set(scatter);
        const sz  = new Float32Array(count);
        const col = new Float32Array(count * 3);
        const base = new THREE.Color(0x00AAFF);
        for (let i = 0; i < count; i++) { col[i*3] = base.r; col[i*3+1] = base.g; col[i*3+2] = base.b; }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
        geo.setAttribute("size",     new THREE.BufferAttribute(sz,  1));
        geo.setAttribute("color",    new THREE.BufferAttribute(col, 3));
        geo.userData = {
            startPos:       scatter,                       // vị trí xuất phát (gán lại lúc nổ)
            startCol:       new Float32Array(count * 3),
            finalTargets:   new Float32Array(count * 3),
            finalCol:       new Float32Array(count * 3),   // màu ảnh — chuyển dần sang khi ghép
            delay:          new Float32Array(count),
            imageIndex:     new Uint8Array(count),
            ready: false,
        };
        const mat = new THREE.PointsMaterial({
            size: CFG.gallerySize, map: TEX.white, transparent: true, opacity: 1.0,
            vertexColors: true, blending: THREE.NormalBlending, depthWrite: false, sizeAttenuation: true,
        });
        groupGallery = new THREE.Points(geo, mat);
        groupGallery.visible = false;
        scene.add(groupGallery);
    }

    async function buildGalleryTargets() {
        if (!groupGallery || galleryBuilding) return;
        galleryBuilding = true;
        const count = CFG.galleryCount, geo = groupGallery.geometry;
        try {
            heartFiles = [await buildFinaleCollage(finalePhotos, camera ? camera.aspect : 9 / 16)];
            const nImg = getGalleryImageCount(), per = Math.floor(count / nImg);
            for (let i = 0; i < count; i++) geo.userData.imageIndex[i] = Math.min(nImg - 1, (i / per) | 0);
            const startX = -CFG.gallerySpacing * ((nImg - 1) / 2);
            const ft = geo.userData.finalTargets;
            for (let idx = 0; idx < nImg; idx++) {
                const b = idx * per, e = idx === nImg - 1 ? count : (idx + 1) * per, pc = e - b;
                const { targets: t, colors: c } = await imageToPointTargets(
                    heartFiles[idx], pc, startX + idx * CFG.gallerySpacing, CFG.galleryY);
                for (let j = 0; j < pc; j++) {
                    const p = b + j;
                    ft[p*3] = t[j*3]; ft[p*3+1] = t[j*3+1]; ft[p*3+2] = t[j*3+2];
                }
                const ca = geo.userData.finalCol;
                for (let j = 0; j < pc; j++) {
                    const p = b + j;
                    ca[p*3] = c[j*3]; ca[p*3+1] = c[j*3+1]; ca[p*3+2] = c[j*3+2];
                }
            }
            geo.userData.ready = galleryReady = true;
            // Dựng lại khi đang ở màn kết (vd xoay điện thoại) → ghép lại từ vị trí hiện tại
            if (state === "GALLERY" && assemblyStart >= 0) {
                geo.userData.startPos.set(geo.attributes.position.array);
                geo.userData.startCol.set(geo.attributes.color.array);
                assemblyStart = -1; assemblyDone = false;
            }
            console.log(`[Gallery Mobile] Build OK — ${count} particles, collage: ${finalePhotos.join(", ")}`);
        } catch (e) {
            console.error("[Gallery Mobile] Build FAILED:", e); galleryReady = false;
        } finally { galleryBuilding = false; }
    }

    function startGallerySequence() {
        if (galleryTimer || gallerySequenceDone) return;
        gallerySequenceDone = false;
        galleryRevealCount = 1; msgMesh.visible = false; msgShown = false; msgWriteStart = -1;
        galleryTimer = setInterval(() => {
            const total = getGalleryImageCount();
            if (++galleryRevealCount >= total) {
                galleryRevealCount = total;
                gallerySequenceDone = true;
                clearInterval(galleryTimer); galleryTimer = null;
                setTimeout(() => { if (state === "GALLERY") { msgMesh.visible = true; msgShown = true; msgWriteStart = Date.now(); } }, REVEAL_MS - 900);
                setTimeout(() => { if (state === "GALLERY" && subMsgMesh) { subMsgMesh.userData.shownAt = Date.now(); subMsgMesh.visible = true; } }, REVEAL_MS + 2100);
            }
        }, CFG.revealStepMs);
    }

    function stopGallerySequence() {
        if (galleryTimer) { clearInterval(galleryTimer); galleryTimer = null; }
        galleryRevealCount = 0; gallerySequenceDone = false;
        if (msgMesh) msgMesh.visible = false;
        if (subMsgMesh) subMsgMesh.visible = false;
    }

    function updateGalleryPoints() {
        if (!groupGallery || !galleryReady || assemblyDone) return;
        if (assemblyStart < 0) beginAssembly();
        const g = groupGallery.geometry, u = g.userData;
        const pos = g.attributes.position.array, col = g.attributes.color.array;
        const S = u.startPos, F = u.finalTargets, SC = u.startCol, FC = u.finalCol, D = u.delay;
        const t = (Date.now() - assemblyStart) / 1000;
        const { burst, spread, travel } = ASSEMBLY;
        const tColor = t - (burst + spread + travel) - COLORING.hold;   // < 0: vẫn còn xanh
        // Vỏ hạt tiếp tục xoay theo đà của quả cầu rồi chậm dần
        const ang = 3.0 * (1 - Math.exp(-t * 1.4)) / 1.4;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        for (let i = 0, i3 = 0; i < CFG.galleryCount; i++, i3 += 3) {
            const tA = burst + D[i] * spread;                       // thời điểm hạt bắt đầu bay về ảnh
            const a  = t >= tA ? 1 : easeOutCubic(t / tA);          // bung ra trong lúc chờ
            const s  = 1 + (0.35 + 0.45 * D[i]) * a;
            const sx = S[i3] * s, sy = S[i3+1] * s, sz = S[i3+2] * s;
            const rx = sx * ca + sz * sa, rz = -sx * sa + sz * ca;
            let x = (t - tA) / travel; x = x < 0 ? 0 : x > 1 ? 1 : x;
            const e = easeInOutCubic(x);
            pos[i3]   = rx + (F[i3]   - rx) * e;
            pos[i3+1] = sy + (F[i3+1] - sy) * e;
            pos[i3+2] = rz + (F[i3+2] - rz) * e;
            let cm = (tColor - D[i] * COLORING.spread) / COLORING.fade;   // gần tâm đổi màu trước
            cm = cm <= 0 ? 0 : cm >= 1 ? 1 : cm * cm * (3 - 2 * cm);
            col[i3]   = SC[i3]   + (FC[i3]   - SC[i3])   * cm;
            col[i3+1] = SC[i3+1] + (FC[i3+1] - SC[i3+1]) * cm;
            col[i3+2] = SC[i3+2] + (FC[i3+2] - SC[i3+2]) * cm;
        }
        if (tColor > COLORING.spread + COLORING.fade) assemblyDone = true;      // xong → ngừng cập nhật (nhẹ máy)
        g.attributes.position.needsUpdate = true;
        g.attributes.color.needsUpdate    = true;
    }

    // ── Animate ────────────────────────────────────────────────────
    function animate() {
        if (!renderer || !scene || !camera) return;
        requestAnimationFrame(animate);
        const time    = Date.now() * 0.001;
        const elapsed = started ? (Date.now() - startTime) : 0;
        const isGallery = state === "GALLERY";
        const nowMs = Date.now();
        const dt = Math.min(0.05, (nowMs - (lastFrameMs || nowMs)) / 1000); lastFrameMs = nowMs;

        if (!isGallery) [groupSphere, groupInner, ...groupRings].forEach(g => g.visible = true);
        if (groupGallery) groupGallery.visible = isGallery;

        // ── GALLERY ──
        if (isGallery) {
            photoMeshes.forEach(m => { m.visible = false; m.scale.set(0, 0, 0); });
            if (!galleryReady && !galleryBuilding) buildGalleryTargets();
            if (galleryReady) { startGallerySequence(); updateGalleryPoints(); }

            // Quả cầu cũ mờ dần + nở ra trong lúc các hạt bung khỏi nó
            const fk = Math.max(0, 1 - (Date.now() - galleryTriggerTime) / SPHERE_FADE_MS);
            [groupSphere, groupInner, ...groupRings].forEach(g => {
                g.visible = fk > 0;
                if (fk <= 0) return;
                g.material.opacity = fk * fk;
                g.scale.setScalar((g.userData.trigScale || 1) * (1 + (1 - fk) * 0.7));
            });
            if (fk > 0) {
                groupSphere.rotation.y += 0.0030 * rotMult;
                groupInner.rotation.y  += 0.0055 * rotMult;
                groupRings.forEach(r => r.rotation.y += r.geometry.userData.speed * rotMult);
            }
            if (subMsgMesh?.visible)   // hiện dần trong 1.8s
                subMsgMesh.material.opacity = Math.min(1, (Date.now() - (subMsgMesh.userData.shownAt || 0)) / 1800);

            // Camera tiếp tục lùi êm về vị trí xem (máy chậm có thể chưa kịp về trong 3.5s finale)
            camera.position.x += (0   - camera.position.x) * 0.06;
            camera.position.y += (0   - camera.position.y) * 0.06;
            camera.position.z += (130 - camera.position.z) * 0.06;
            camera.fov        += (60  - camera.fov)        * 0.06;
            camera.lookAt(0, 0, 0);
            camera.updateProjectionMatrix();

            // Màn dọc: thu nhỏ chữ cho vừa bề ngang màn hình
            const visW = 2 * Math.tan(Math.PI / 6) * 130 * camera.aspect * 0.92;
            if (msgMesh)    msgMesh.scale.setScalar(Math.min(1, visW / 72));
            if (subMsgMesh) subMsgMesh.scale.setScalar(Math.min(1, visW / subMsgW));

            // Reveal chữ trái→phải như viết tay
            if (msgShown && msgWriteStart > 0 && mCtx && mTex) {
                const wp = Math.min((Date.now() - msgWriteStart) / 2500, 1.0);
                mCtx.clearRect(0, 0, 1024, 256);
                mCtx.save();
                mCtx.beginPath();
                mCtx.rect(msgTextX, 0, wp * msgTextW, 256);
                mCtx.clip();
                mCtx.font = '700 120px "Dancing Script", cursive';
                mCtx.textAlign = "center";
                mCtx.fillStyle = "#FFFFFF";
                mCtx.shadowColor = "#00AAFF"; mCtx.shadowBlur = 35;
                mCtx.fillText("Cảm ơn Lan Vi", 512, 128);
                mCtx.restore();
                mTex.needsUpdate = true;
            }

            renderer.render(scene, camera);
            return;
        }

        // ── SPHERE ──
        morph(groupSphere, "sphere");
        morph(groupInner,  "sphere");
        groupRings.forEach(r => morph(r, "sphere"));

        if (photoRevealed[0] && !sphereExpanded) sphereExpanded = true;
        if (sphereExpanded) {
            rotMult = rotMult + (0.3 - rotMult) * 0.018;
            camera.position.z = camera.position.z + (8 - camera.position.z) * 0.035;
            camera.fov = camera.fov + (90 - camera.fov) * 0.025;
            camera.updateProjectionMatrix();
        }

        groupSphere.rotation.y += 0.0030 * rotMult;
        groupInner.rotation.y  += 0.0055 * rotMult;
        groupRings.forEach(r => r.rotation.y += r.geometry.userData.speed * rotMult);

        const beat = 1 + Math.sin(time * 1.6) * 0.025;
        // Finale: quả cầu co lại và sáng dần trước khi bung ra
        const fp      = finaleStarted ? Math.min((Date.now() - finalePhaseStart) / FINALE_MS, 1) : 0;
        const implode = 1 - 0.22 * fp * fp * fp;
        const glow    = 1 + 1.3 * fp * fp;
        groupSphere.scale.setScalar(beat * implode);
        groupInner.scale.setScalar(beat * 1.03 * implode);
        groupRings.forEach(r => r.scale.setScalar(implode));

        // Shimmer sphere
        const scol  = groupSphere.geometry.attributes.color.array;
        const sbase = groupSphere.geometry.userData.base;
        const sph   = groupSphere.geometry.userData.phase;
        for (let i = 0; i < CFG.sphereCount; i++) {
            const b = (0.55 + 0.45 * Math.sin(time * 5 + sph[i])) * glow;
            scol[i*3] = sbase[i*3]*b; scol[i*3+1] = sbase[i*3+1]*b; scol[i*3+2] = sbase[i*3+2]*b;
        }
        groupSphere.geometry.attributes.color.needsUpdate = true;

        // Shimmer rings
        groupRings.forEach(r => {
            const c = r.geometry.attributes.color.array;
            const p = r.geometry.userData.phase;
            const br = r.geometry.userData.baseR, bg = r.geometry.userData.baseG, bb = r.geometry.userData.baseB;
            const n = r.geometry.userData.sphere.length / 3;
            for (let i = 0; i < n; i++) {
                const bv = (0.5 + 0.5 * Math.sin(time * 8 + p[i])) * glow;
                c[i*3] = br*bv; c[i*3+1] = bg*bv; c[i*3+2] = bb*bv;
            }
            r.geometry.attributes.color.needsUpdate = true;
        });

        // ── Gyro: sphere rotate theo tilt điện thoại ──
        gyroGamma += (rawGamma - gyroGamma) * 0.07;
        gyroBeta  += (rawBeta  - gyroBeta)  * 0.07;
        if (gyroGroup && !finaleStarted) {
            const tiltZ = -(gyroGamma / 90) * 0.45;           // nghiêng trái/phải
            const tiltX =  (gyroBeta  - 90) / 90 * 0.40;     // nghiêng tiến/lùi
            gyroGroup.rotation.x += (tiltX - gyroGroup.rotation.x) * 0.07;
            gyroGroup.rotation.z += (tiltZ - gyroGroup.rotation.z) * 0.07;
        }

        // ── Photo timeline (grid photos only) ──
        photoDelays.forEach((delay, i) => {
            if (delay === Infinity) return;
            if (elapsed >= delay && !photoRevealed[i]) {
                photoRevealed[i] = true;
                const theta = Math.random() * Math.PI * 2;
                const phi   = Math.acos(2 * Math.random() - 1);
                const R     = CFG.sphereRadius;
                photoEmergePos[i] = new THREE.Vector3(
                    R * Math.sin(phi) * Math.cos(theta),
                    R * Math.cos(phi),
                    R * Math.sin(phi) * Math.sin(theta)
                );
                photoMeshes[i].position.copy(photoEmergePos[i]);
                photoMeshes[i].scale.set(0, 0, 0);
                photoMeshes[i].visible = true;
            }
        });

        // ── Animate ảnh / Finale ──
        if (finaleStarted) {
            const progress = Math.min((Date.now() - finalePhaseStart) / FINALE_MS, 1.0);

            // Ảnh bị hút xoáy vào lõi quả cầu, nhỏ dần
            const origin = new THREE.Vector3(0, 0, 0);
            const tiny   = new THREE.Vector3(0.01, 0.01, 0.01);
            const kP = 1 - Math.exp(-dt * 1.5);
            const sw = dt * (0.5 + 2.5 * progress), cw = Math.cos(sw), sn = Math.sin(sw);
            photoMeshes.forEach(m => {
                if (!m.visible) return;
                const x = m.position.x, z = m.position.z;
                m.position.x = x * cw + z * sn; m.position.z = -x * sn + z * cw;
                m.position.lerp(origin, kP); m.scale.lerp(tiny, kP * 0.8);
                m.lookAt(camera.position);
            });

            // Camera trượt theo cung tròn quanh quả cầu về chính diện (không cắt xuyên qua các vòng sáng)
            const kC = 1 - Math.exp(-dt * 1.3);
            let az = Math.atan2(camera.position.x, camera.position.z);
            let rr = Math.hypot(camera.position.x, camera.position.z);
            az += (0 - az) * kC;
            rr += (130 - rr) * (1 - Math.exp(-dt * 1.1));
            camera.position.set(rr * Math.sin(az), camera.position.y + (0 - camera.position.y) * kC, rr * Math.cos(az));
            camera.lookAt(0, 0, 0);
            camera.fov += (60 - camera.fov) * (1 - Math.exp(-dt * 1.0));
            camera.updateProjectionMatrix();

            // Quả cầu tăng tốc dần (co lại + sáng lên ở phần SPHERE phía trên), rồi bung thành ảnh
            const accelTarget = 1.0 + Math.pow(progress, 1.5) * 17.0;
            rotMult = Math.min(rotMult + (accelTarget - rotMult) * (1 - Math.exp(-dt * 3)), 18.0);

            if (progress >= 1.0) triggerGallery();
        } else if (cloudStarted) {
            // ── CLOUD PHASE: ký ức nổi trôi ──
            const ct = Date.now() - cloudStartTime;
            const CLOUD_DURATION = 25000; // 25s (shorter for mobile)

            const caption = document.getElementById('cloud-caption');
            if (caption) {
                if (ct >= 3000 && ct < CLOUD_DURATION - 1500) caption.classList.add('show');
                else caption.classList.remove('show');
            }

            const ORBIT_R = 125;
            const orbitAngle = ct * 0.001 * 0.055;

            const tx = Math.sin(orbitAngle) * ORBIT_R;
            const tz = Math.cos(orbitAngle) * ORBIT_R;
            const ty = Math.sin(ct * 0.001 * 0.018) * 22;
            camera.position.x += (tx - camera.position.x) * 0.02;
            camera.position.y += (ty - camera.position.y) * 0.02;
            camera.position.z += (tz - camera.position.z) * 0.02;
            camera.lookAt(new THREE.Vector3(0, 0, 0));
            camera.fov += (60 - camera.fov) * 0.02;
            camera.updateProjectionMatrix();
            rotMult += (1.0 - rotMult) * 0.02;

            for (let i = MAX_PHOTOS; i < photoMeshes.length; i++) {
                const ci = i - MAX_PHOTOS;
                if (ct >= ci * 1400 && !photoRevealed[i]) {
                    photoRevealed[i]    = true;
                    photoRevealTimes[i] = Date.now();
                    const target = photoPositions[i];
                    const dir    = target.clone().normalize();
                    photoEmergePos[i] = dir.multiplyScalar(CFG.sphereRadius);
                    photoMeshes[i].position.copy(photoEmergePos[i]);
                    photoMeshes[i].scale.set(0.05, 0.05, 0.05);
                    photoMeshes[i].visible = true;
                }
            }

            const targetScaleC = new THREE.Vector3(2.4, 2.4, 2.4);
            photoMeshes.forEach((mesh, i) => {
                if (!photoRevealed[i]) return;
                const base   = photoPositions[i];
                const floatY = Math.sin(time * 0.4 + i * 1.1) * 1.5;
                let lerpF;
                if (i >= MAX_PHOTOS && photoRevealTimes[i]) {
                    const age = (Date.now() - photoRevealTimes[i]) * 0.001;
                    lerpF = Math.max(0.018, 0.13 * Math.exp(-age * 1.6));
                } else {
                    lerpF = 0.022;
                }
                mesh.position.lerp(new THREE.Vector3(base.x, base.y + floatY, base.z), lerpF);
                mesh.scale.lerp(targetScaleC, lerpF * 0.85);
                mesh.lookAt(camera.position);
            });

            if (ct >= CLOUD_DURATION) {
                finaleStarted    = true;
                finalePhaseStart = Date.now();
            }
        } else {
            const targetScale = new THREE.Vector3(2.4, 2.4, 2.4);
            photoMeshes.forEach((mesh, i) => {
                if (!photoRevealed[i]) return;
                const base   = photoPositions[i];
                const floatY = Math.sin(time * 0.5 + i * 1.1) * 1.2;
                mesh.position.lerp(new THREE.Vector3(base.x, base.y + floatY, base.z), 0.03);
                mesh.scale.lerp(targetScale, 0.03);
                mesh.lookAt(camera.position);
            });
            const allGridOut    = photoRevealed.slice(0, MAX_PHOTOS).every(r => r);
            const lastGridDelay = photoDelays[MAX_PHOTOS - 1] || 0;
            if (allGridOut && elapsed >= lastGridDelay + 2000 && !cloudStarted) {
                cloudStarted   = true;
                cloudStartTime = Date.now();
                for (let i = 0; i < MAX_PHOTOS; i++) {
                    const phi   = Math.acos(2 * Math.random() - 1);
                    const theta = Math.random() * Math.PI * 2;
                    const r     = 90 + Math.random() * 40;
                    photoPositions[i] = new THREE.Vector3(
                        r * Math.sin(phi) * Math.cos(theta),
                        r * Math.cos(phi) * 0.65,
                        r * Math.sin(phi) * Math.sin(theta)
                    );
                }
            }
        }

        if (elapsed >= galleryDelay) triggerGallery();

        renderer.render(scene, camera);
        renderer.autoClear = false;
        renderer.clearDepth();
        renderer.render(photoScene, camera);
        renderer.autoClear = true;
    }

    // ── Music (can start early, guarded against double-init) ──────
    function startMusic() {
        if (bgMusic) return;
        bgMusic = new Audio(MUSIC_URL); bgMusic.preload = 'auto'; bgMusic.volume = 1.0;
        bgMusic.muted = true; bgMusic.currentTime = MUSIC_START;
        // Some browsers ignore currentTime before metadata loads: seek again once it has.
        bgMusic.addEventListener('loadedmetadata', () => {
            if (bgMusic.currentTime < MUSIC_START) bgMusic.currentTime = MUSIC_START;
        }, { once: true });
        // Loop back to 0:20 instead of 0:00.
        bgMusic.addEventListener('ended', () => {
            bgMusic.currentTime = MUSIC_START; bgMusic.play().catch(() => {});
        });
        bgMusic.play().then(() => { bgMusic.muted = false; bgMusic.volume = 1.0; }).catch(() => {
            document.addEventListener('click', () => { bgMusic.muted = false; bgMusic.play().catch(() => {}); }, { once: true });
        });
    }
    window.addEventListener('music-early', startMusic);

    // ── Start ──────────────────────────────────────────────────────
    async function startSystem() {
        if (started) return; started = true;

        const btn = document.getElementById("btnStart");
        if (btn) btn.style.display = "none";

        startMusic();

        let photos = await fetchPhotoList();
        shuffle(photos);

        // Ảnh màn kết: ưu tiên FINALE_PHOTOS, thiếu thì lấy thêm từ danh sách
        finalePhotos = FINALE_PHOTOS.filter(p => photos.includes(p));
        for (const p of photos) {
            if (finalePhotos.length >= FINALE_COUNT) break;
            if (!finalePhotos.includes(p)) finalePhotos.push(p);
        }

        photos = photos.slice(0, MAX_PHOTOS + CLOUD_COUNT); // 32 photos total

        // Gán state động
        photoFiles     = photos;
        photoTextures  = Array(photos.length).fill(null);
        photoAspects   = Array(photos.length).fill(3 / 4);
        photos.forEach((url, i) => loadPhotoTexture(url, i));
        photoPositions = computePhotoPositions(photos.length);
        photoRevealed  = Array(photos.length).fill(false);
        photoEmergePos = Array(photos.length).fill(null);

        let t = 3000;
        photoDelays = photos.map((_, i) => {
            if (i >= MAX_PHOTOS) return Infinity;
            const d = t;
            t += 2000 + Math.random() * 1000;
            return d;
        });
        galleryDelay = 999999;

        startTime = Date.now();
        init3D();
        window.addEventListener("resize", resizeToContainer);
        window.addEventListener("orientationchange", () => {
            setTimeout(() => {
                resizeToContainer();
                // Rebuild gallery targets with updated camera aspect after rotation
                if (galleryReady || state === "GALLERY") {
                    galleryReady = false;
                    galleryBuilding = false;
                    buildGalleryTargets();
                }
            }, 300);
        });

        // ── Gyroscope (request permission on first touch for iOS) ──
        const onGyro = e => { rawGamma = e.gamma || 0; rawBeta = e.beta || 0; };
        let gyroActive = false;
        const enableGyro = () => {
            if (gyroActive) return; gyroActive = true;
            if (typeof DeviceOrientationEvent?.requestPermission === 'function') {
                DeviceOrientationEvent.requestPermission()
                    .then(p => { if (p === 'granted') window.addEventListener('deviceorientation', onGyro); })
                    .catch(() => {});
            } else {
                window.addEventListener('deviceorientation', onGyro);
            }
        };

        // ── Tap sphere → morph thành collage ảnh ──
        let tapStart = null;
        const cont = document.getElementById('canvas-container');
        if (cont) {
            cont.addEventListener('touchstart', e => {
                enableGyro();
                if (e.touches.length === 1)
                    tapStart = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
            }, { passive: true });
            cont.addEventListener('touchend', e => {
                if (!tapStart || state !== 'SPHERE' || finaleStarted || cloudStarted) { tapStart = null; return; }
                const dx = e.changedTouches[0].clientX - tapStart.x;
                const dy = e.changedTouches[0].clientY - tapStart.y;
                if (Math.hypot(dx, dy) < 15 && Date.now() - tapStart.t < 350) {
                    finaleStarted = true; finalePhaseStart = Date.now();
                }
                tapStart = null;
            }, { passive: true });
        }
    }

    window.addEventListener("magic-start", startSystem, { once: true });
})();
