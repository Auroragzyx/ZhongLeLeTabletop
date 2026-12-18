// =========================================================================
// 《星轨五子棋 2.0 (Astral Gomoku 2.0)》商业级 3D 占星星盘引擎
// 独占模块：assets/gomoku_v2.js
// =========================================================================
(function () {
  'use strict';

  window.GomokuApp = (() => {
    const GRID_N = 15;
    const CELL = 0.72;
    const BOARD_W = 11.6;
    const COL_LABELS = 'ABCDEFGHIJKLMNO';
    const DIRS = [[0, 1], [1, 0], [1, 1], [1, -1]];
    const DIFF_LABELS = { easy: '星尘学徒', medium: '星图弈士', hard: '观星宗师' };

    // 外部可替换商业级资产标准挂点路径
    const EXTERNAL_ASSET_PATHS = {
      boardBase: 'assets/models/gomoku/board_base.glb',
      stoneBlack: 'assets/models/gomoku/stone_black.glb',
      stoneWhite: 'assets/models/gomoku/stone_white.glb',
      sunOrb: 'assets/models/gomoku/sun_orb.glb',
      moonOrb: 'assets/models/gomoku/moon_orb.glb',
      skybox: null
    };

    const cfg = {
      ruleStyle: 'astral',
      humanColor: 1, // 1=黑(先手), 2=白(后手)
      aiColor: 2,
      difficulty: 'hard',
      maxUndos: 3,
      allowUndo: true,
      vsAI: true,
      showNumbers: true
    };

    let isMultiplayer = false;
    let mpPlayerMeta = null;
    let mpUndoAwaitingRemote = false;
    let mpUndoAwaitTimeout = null;
    let mpUndoExpectedMoveCount = null;
    let mpSeatToColor = { 0: 1, 1: 2 };
    const mpOfflineAIColors = new Set();
    let matchPaused = false;
    let pauseReason = '';
    let mpHooksRegistered = false;

    let grid = Array.from({ length: GRID_N }, () => Array(GRID_N).fill(0));
    let moveHistory = []; // [{ r, c, color, mesh, dropStartMs, dropDone, baseScale }]
    let currentTurn = 1;
    let gameOver = false;
    let aiThinking = false;
    let aiMoveTimeout = null;
    let matchGen = 0;
    let lastResCount = { 1: 0, 2: 0 };

    let undoUsedByColor = { 1: 0, 2: 0 };
    function getLocalUndoUsed() {
      return undoUsedByColor[cfg.humanColor] || 0;
    }
    let undoWindowActive = false;
    let undoWindowSec = 0;
    let undoWindowTimer = null;
    let undoConsentPending = false;
    let undoConsentSec = 0;
    let undoConsentTimer = null;
    let undoConsentExpectedMoveCount = null;
    let aiUndoTimeout = null;

    // 重开二次确认状态
    let restartArmed = false;
    let restartArmTimer = null;

    // Toast 自动淡出计时器
    let toastHideTimer = null;

    // 3D 核心对象
    let scene = null, camera = null, renderer = null, boardGroup = null;
    let keyLight = null;
    let proceduralFrameGroup = null, externalBoardAnchor = null;
    let yellowRingGroup = null, purpleRingGroup = null;
    let sunMountGroup = null, moonMountGroup = null;
    let sunCoreSpinGroup = null, moonSculptGroup = null;
    let nebulaHaloMesh = null, skyboxMesh = null, envRenderTarget = null;
    let stonesGroup = null, instancedStonesGroup = null, resonanceGroup = null, fxGroup = null;
    let lastMoveRing = null, hoverGroup = null, hoverStoneMesh = null, hoverReticleMesh = null;
    let crosshairGroup = null, crossLineH = null, crossLineV = null, crossTickH = null, crossTickV = null;
    let hintGroup = null;

    // 共享几何体与材质缓存（防显存泄漏与重复分配）
    const sharedStoneAssets = {
      initialized: false,
      coreGeo: null,
      ringGeo: null,
      numGeo: null,
      contactShadowGeo: null,
      contactShadowTex: null,
      contactShadowMat: null,
      sparkGeo: null,
      blackMat: null,
      whiteMat: null,
      blackRingMat: null,
      whiteRingMat: null,
      jadeTex: null
    };

    // 外部模型自动替换状态
    const externalAssets = {
      probed: false,
      boardBase: false,
      stoneBlack: false,
      stoneWhite: false,
      sunOrb: false,
      moonOrb: false,
      skybox: false,
      stoneBlackTemplate: null,
      stoneWhiteTemplate: null
    };

    // GPU 硬件合批渲染（已落稳的同色定制棋子各 1 DrawCall + 全部柔影接触圆盘 1 DrawCall）
    const instancedStoneBatches = { 1: null, 2: null }; // color -> { instMesh, localMatrix, maxCount }
    let contactShadowInstBatch = null; // { instMesh, maxCount }
    const instTmpMat = typeof THREE !== 'undefined' ? new THREE.Matrix4() : null;
    const shDummyPos = typeof THREE !== 'undefined' ? new THREE.Vector3() : null;
    const shDummyQuat = typeof THREE !== 'undefined' ? new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)) : null;
    const shDummyScale = typeof THREE !== 'undefined' ? new THREE.Vector3(1, 1, 1) : null;

    // 全局画质档位联动（同步客户端顶栏 fast / balanced / ultra）
    const CLIENT_PERF_KEY = 'ZLL_CLIENT_PERF_TIER_V1';
    const CLIENT_SETTINGS_KEY = 'ZLL_CLIENT_GAME_SETTINGS_V1';
    let activeQualityTier = 'fast';
    let activePixelRatio = 1.0;
    let lastQualitySignature = '';
    let lastQualityPollMs = 0;
    let qualitySyncBound = false;

    let stoneMeshes = new Map(); // "r,c" -> Group
    let numberTexCache = new Map();
    let numberMatCache = new Map();
    const bursts = [];
    let shockwaves = [];
    let radialSparks = [];
    let winColumns = [];
    let resonanceOuterMeshes = [];

    // 背景 0.6 倍速角色彩色流星
    let meteorCanvas = null, meteorCtx = null;
    let meteorList = [];
    let meteorNextAtMs = 0;
    let meteorWasDirty = false;

    // 渲染循环与 FPS 兜底统计
    let loopStarted = false, renderRafId = null, renderLoopObserversBound = false, lastTick = performance.now();
    let fpsFrames = 0, fpsLastSample = performance.now();

    // 相机轨道参数（含五连绝杀平缓微推近）
    let isTopView = false;
    let camYaw = 0, camPitch = 0.88, camDist = 20.4;
    let targetYaw = 0, targetPitch = 0.88, targetDist = 20.4;
    let camLookX = 0, camLookY = 0, camLookZ = 0;
    let targetLookX = 0, targetLookY = 0, targetLookZ = 0;

    // 指针状态（左键纯落子，右键/中键拖拽旋转）
    let isOrbitDragging = false;
    let orbitButton = -1;
    let lastPtrX = 0, lastPtrY = 0;
    let leftDownActive = false, leftDownX = 0, leftDownY = 0;
    let touchDragActive = false, touchMoved = 0;

    // 独立轻巧玉石叩击音效缓存（不改动全局 playSound）
    let localNoiseBuffer = null;

    const raycaster = typeof THREE !== 'undefined' ? new THREE.Raycaster() : null;
    const hitPlane = typeof THREE !== 'undefined' ? new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.04) : null;
    const hitPt = typeof THREE !== 'undefined' ? new THREE.Vector3() : null;

    function coordText(r, c) {
      return `${COL_LABELS[c]}${GRID_N - r}`;
    }

    function gridToWorld(r, c) {
      return {
        x: (c - 7) * CELL,
        z: (r - 7) * CELL
      };
    }

    function worldToGrid(x, z) {
      const c = Math.round(x / CELL + 7);
      const r = Math.round(z / CELL + 7);
      if (r < 0 || r >= GRID_N || c < 0 || c >= GRID_N) return null;
      const w = gridToWorld(r, c);
      if (Math.hypot(x - w.x, z - w.z) > CELL * 0.56) return null;
      return { r, c };
    }

    function safeMarkShared(obj) {
      if (window.markSharedAsset) return window.markSharedAsset(obj);
      return obj;
    }

    function safeDispose(obj) {
      if (!obj) return;
      if (window.disposeObject3D) {
        window.disposeObject3D(obj);
      } else if (typeof obj.traverse === 'function') {
        obj.traverse(n => {
          if (n.geometry && n.geometry.dispose && !(n.geometry.userData && n.geometry.userData._sharedAsset)) {
            n.geometry.dispose();
          }
          if (n.material) {
            const mats = Array.isArray(n.material) ? n.material : [n.material];
            mats.forEach(m => {
              if (m && m.dispose && !(m.userData && m.userData._sharedAsset)) m.dispose();
            });
          }
        });
      }
    }

    // 静止对象矩阵冻结：跳过每帧无意义的子树矩阵重算
    function freezeStaticSubtree(root) {
      if (!root || typeof root.traverse !== 'function') return;
      root.traverse(obj => {
        obj.matrixAutoUpdate = false;
        obj.updateMatrix();
      });
      if (typeof root.updateMatrixWorld === 'function') {
        root.updateMatrixWorld(true);
      }
    }

    // =========================================================================
    // 0. 全局「极速 / 均衡 / 超清」画质档位实时联动
    // =========================================================================
    function readClientQualityState() {
      let rawTier = '';
      let rawSet = '';
      let tier = '';
      let settings = null;
      try {
        rawTier = localStorage.getItem(CLIENT_PERF_KEY) || '';
      } catch (_) {}
      try {
        rawSet = localStorage.getItem(CLIENT_SETTINGS_KEY) || '';
        if (rawSet) settings = JSON.parse(rawSet);
      } catch (_) {}
      if (!settings && typeof window.getClientGameSettings === 'function') {
        try { settings = window.getClientGameSettings(); } catch (_) {}
      }
      if (rawTier === 'fast' || rawTier === 'balanced' || rawTier === 'ultra') {
        tier = rawTier;
      } else if (settings && (settings.perfTier === 'fast' || settings.perfTier === 'balanced' || settings.perfTier === 'ultra')) {
        tier = settings.perfTier;
      } else if (settings && (settings.qualityTier === 'fast' || settings.qualityTier === 'balanced' || settings.qualityTier === 'ultra')) {
        tier = settings.qualityTier;
      } else {
        tier = 'fast';
      }
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      let pixelRatio = 1.0;
      if (tier === 'ultra') {
        pixelRatio = Math.min(dpr, 1.75);
      } else if (tier === 'balanced') {
        pixelRatio = Math.min(dpr, 1.3);
      } else {
        pixelRatio = 1.0;
        if (settings && typeof settings.resolutionScale === 'number' && settings.resolutionScale > 0 && settings.resolutionScale < 1.0) {
          pixelRatio = Math.max(0.5, settings.resolutionScale);
        }
      }
      const sig = `${tier}|${pixelRatio.toFixed(3)}|${rawSet}`;
      return { tier, pixelRatio, sig };
    }

    function applyQualitySettings(force = false, explicitTier = null) {
      let state;
      if (explicitTier === 'fast' || explicitTier === 'balanced' || explicitTier === 'ultra') {
        const dpr = Math.max(1, window.devicePixelRatio || 1);
        const pr = explicitTier === 'ultra'
          ? Math.min(dpr, 1.75)
          : (explicitTier === 'balanced' ? Math.min(dpr, 1.3) : 1.0);
        state = { tier: explicitTier, pixelRatio: pr, sig: `${explicitTier}|${pr.toFixed(3)}|explicit` };
      } else {
        state = readClientQualityState();
      }
      if (!force && state.sig === lastQualitySignature) return;
      lastQualitySignature = state.sig;
      activeQualityTier = state.tier;
      activePixelRatio = state.pixelRatio;

      if (renderer) {
        renderer.setPixelRatio(activePixelRatio);
        // 彻底关闭高模实时 ShadowMap 通道，以共享 Contact Shadow 接触柔影替代
        renderer.shadowMap.enabled = false;
        renderer.shadowMap.autoUpdate = false;
        const el = document.getElementById('gomoku-3d-stage');
        if (el) {
          const w = el.clientWidth || window.innerWidth;
          const h = el.clientHeight || window.innerHeight;
          renderer.setSize(w, h, false);
        }
      }
      if (keyLight) {
        keyLight.castShadow = false;
      }
      resizeMeteorCanvas();
    }

    function syncQualitySettings(force = false) {
      applyQualitySettings(force, null);
    }

    function bindQualitySyncListeners() {
      if (qualitySyncBound) return;
      qualitySyncBound = true;

      // 1) 无侵入包裹客户端全局画质切换回调，确保设置弹窗切档零延迟生效
      if (typeof window.updateClientSetting === 'function' && !window.updateClientSetting.__zllGomokuWrapped) {
        const origUpdate = window.updateClientSetting;
        const wrappedUpdate = function () {
          const ret = origUpdate.apply(this, arguments);
          syncQualitySettings(false);
          return ret;
        };
        wrappedUpdate.__zllGomokuWrapped = true;
        window.updateClientSetting = wrappedUpdate;
      }
      if (typeof window.setClientPerfTier === 'function' && !window.setClientPerfTier.__zllGomokuWrapped) {
        const origSetTier = window.setClientPerfTier;
        const wrappedSetTier = function () {
          const ret = origSetTier.apply(this, arguments);
          syncQualitySettings(false);
          return ret;
        };
        wrappedSetTier.__zllGomokuWrapped = true;
        window.setClientPerfTier = wrappedSetTier;
      }

      // 2) 监听顶栏画质下拉按钮与设置面板档位点击，切档后立刻同步
      document.addEventListener('click', (e) => {
        const t = e && e.target;
        if (!t || typeof t.closest !== 'function') return;
        const tierBtn = t.closest('#zll-client-fps-hud button[data-tier], [id^="set-tier-"], [id^="set-res-"], [id^="set-shadow-"]');
        if (tierBtn) {
          setTimeout(() => syncQualitySettings(false), 0);
        }
      }, true);

      // 3) 跨窗口/本地存储变化同步
      window.addEventListener('storage', (e) => {
        if (!e || e.key === CLIENT_PERF_KEY || e.key === CLIENT_SETTINGS_KEY) {
          syncQualitySettings(false);
        }
      });
    }

    // =========================================================================
    // 1. 升级版清脆玉石叩击音效 & 五连递进星铃音（不破坏全局 playSound）
    // =========================================================================
    function resolveAudioContext() {
      try {
        if (typeof getAudioContext === 'function') {
          const ctx = getAudioContext();
          if (ctx) return ctx;
        }
      } catch (_) {}
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        if (!window.__zllGomokuAudioCtx) window.__zllGomokuAudioCtx = new AC();
        if (window.__zllGomokuAudioCtx.state === 'suspended') {
          window.__zllGomokuAudioCtx.resume();
        }
        return window.__zllGomokuAudioCtx;
      } catch (_) {
        return null;
      }
    }

    function resolveVolumeScale() {
      try {
        if (typeof masterGainScale === 'number') return masterGainScale;
      } catch (_) {}
      return 0.7;
    }

    function playJadeStoneSound(color) {
      const vol = resolveVolumeScale();
      if (vol <= 0.01) return;
      const ctx = resolveAudioContext();
      if (!ctx) {
        if (typeof playSound === 'function') playSound('stone');
        return;
      }
      try {
        const now = ctx.currentTime;
        const isBlack = color === 1;

        // 1) 短促带通滤波白噪：模拟玉石触碰石质星盘的清脆瞬态叩击
        if (!localNoiseBuffer || localNoiseBuffer.sampleRate !== ctx.sampleRate) {
          const len = Math.floor(ctx.sampleRate * 0.045);
          localNoiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
          const data = localNoiseBuffer.getChannelData(0);
          for (let i = 0; i < len; i++) {
            data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.22));
          }
        }
        const noise = ctx.createBufferSource();
        noise.buffer = localNoiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(isBlack ? 2350 : 2850, now);
        bp.Q.setValueAtTime(2.6, now);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.32 * vol, now);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.036);
        noise.connect(bp);
        bp.connect(nGain);
        nGain.connect(ctx.destination);
        noise.start(now);
        noise.stop(now + 0.042);

        // 2) 木石底腔闷击（体鸣）
        const bodyOsc = ctx.createOscillator();
        const bodyGain = ctx.createGain();
        bodyOsc.type = 'triangle';
        bodyOsc.frequency.setValueAtTime(isBlack ? 330 : 395, now);
        bodyOsc.frequency.exponentialRampToValueAtTime(isBlack ? 115 : 145, now + 0.055);
        bodyGain.gain.setValueAtTime(0.18 * vol, now);
        bodyGain.gain.exponentialRampToValueAtTime(0.002, now + 0.062);
        bodyOsc.connect(bodyGain);
        bodyGain.connect(ctx.destination);
        bodyOsc.start(now);
        bodyOsc.stop(now + 0.068);

        // 3) 玉石高频清越泛音
        const overtone = ctx.createOscillator();
        const ovGain = ctx.createGain();
        overtone.type = 'sine';
        const fBase = isBlack ? 1180 : 1420;
        overtone.frequency.setValueAtTime(fBase, now);
        overtone.frequency.exponentialRampToValueAtTime(fBase * 1.16, now + 0.045);
        ovGain.gain.setValueAtTime(0.075 * vol, now);
        ovGain.gain.exponentialRampToValueAtTime(0.0015, now + 0.068);
        overtone.connect(ovGain);
        ovGain.connect(ctx.destination);
        overtone.start(now);
        overtone.stop(now + 0.072);
      } catch (_) {
        if (typeof playSound === 'function') playSound('stone');
      }
    }

    function playWinStepChime(stepIdx) {
      const vol = resolveVolumeScale();
      if (vol <= 0.01) return;
      const ctx = resolveAudioContext();
      if (!ctx) return;
      try {
        const notes = [523.25, 659.25, 783.99, 987.77, 1318.51];
        const freq = notes[Math.min(stepIdx, notes.length - 1)];
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.015, now + 0.24);
        gain.gain.setValueAtTime(0.16 * vol, now);
        gain.gain.exponentialRampToValueAtTime(0.002, now + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.30);
      } catch (_) {}
    }

    // =========================================================================
    // 2. 程序化深空星云 PMREM 环境反射贴图 & 棋盘/玉石纹理
    // =========================================================================
    function buildProceduralNebulaEnvTexture() {
      const W = 1024, H = 512;
      const cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      const g = cv.getContext('2d');

      // 深空梯度底色
      const sky = g.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0.0, '#090C1E');
      sky.addColorStop(0.32, '#1A1338');
      sky.addColorStop(0.55, '#121830');
      sky.addColorStop(1.0, '#050712');
      g.fillStyle = sky;
      g.fillRect(0, 0, W, H);

      // 香槟金与星紫星云高光区（供金属边框与玉石/黑曜石反射丰富层次）
      const nebulae = [
        [W * 0.24, H * 0.28, 230, 'rgba(246, 212, 146, 0.42)'],
        [W * 0.72, H * 0.26, 260, 'rgba(167, 139, 250, 0.48)'],
        [W * 0.50, H * 0.16, 220, 'rgba(255, 244, 218, 0.32)'],
        [W * 0.86, H * 0.48, 190, 'rgba(124, 58, 237, 0.36)'],
        [W * 0.12, H * 0.52, 180, 'rgba(217, 169, 98, 0.26)']
      ];
      nebulae.forEach(([x, y, rad, col]) => {
        const rg = g.createRadialGradient(x, y, 4, x, y, rad);
        rg.addColorStop(0, col);
        rg.addColorStop(0.55, col.replace(/[\d.]+\)$/, '0.12)'));
        rg.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = rg;
        g.beginPath();
        g.arc(x, y, rad, 0, Math.PI * 2);
        g.fill();
      });

      // 细碎高光星点反射源
      for (let i = 0; i < 220; i++) {
        const sx = ((Math.sin(i * 19.31) * 43758.5453) % 1 + 1) % 1 * W;
        const sy = ((Math.sin(i * 91.17) * 24634.6345) % 1 + 1) % 1 * H * 0.8;
        const r = i % 9 === 0 ? 3.2 : (i % 3 === 0 ? 1.8 : 1.0);
        g.fillStyle = i % 4 === 0 ? 'rgba(254, 240, 198, 0.85)' : 'rgba(216, 198, 255, 0.72)';
        g.beginPath();
        g.arc(sx, sy, r, 0, Math.PI * 2);
        g.fill();
      }

      const tex = new THREE.CanvasTexture(cv);
      tex.mapping = THREE.EquirectangularReflectionMapping;
      if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
      return tex;
    }

    function applyEnvironmentFromTexture(equirectTex) {
      if (!renderer || !scene || typeof THREE.PMREMGenerator !== 'function') return;
      try {
        const pmrem = new THREE.PMREMGenerator(renderer);
        pmrem.compileEquirectangularShader();
        const rt = pmrem.fromEquirectangular(equirectTex);
        if (envRenderTarget && envRenderTarget.dispose) {
          try { envRenderTarget.dispose(); } catch (_) {}
        }
        envRenderTarget = rt;
        safeMarkShared(rt.texture);
        scene.environment = rt.texture;
        pmrem.dispose();
      } catch (_) {}
    }

    function createNebulaFloorHaloTexture() {
      const S = 512;
      const cv = document.createElement('canvas');
      cv.width = S; cv.height = S;
      const g = cv.getContext('2d');
      const cx = S / 2, cy = S / 2;

      const rg = g.createRadialGradient(cx, cy, S * 0.14, cx, cy, S * 0.49);
      rg.addColorStop(0.0, 'rgba(139, 92, 246, 0.42)');
      rg.addColorStop(0.45, 'rgba(109, 40, 217, 0.24)');
      rg.addColorStop(0.72, 'rgba(212, 168, 92, 0.12)');
      rg.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, S, S);

      // 细腻占星罗盘虚线光环
      g.strokeStyle = 'rgba(232, 198, 134, 0.24)';
      g.lineWidth = 2;
      g.setLineDash([8, 12]);
      g.beginPath();
      g.arc(cx, cy, S * 0.40, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);

      g.strokeStyle = 'rgba(192, 132, 252, 0.22)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(cx, cy, S * 0.44, 0, Math.PI * 2);
      g.stroke();

      const tex = new THREE.CanvasTexture(cv);
      if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
      safeMarkShared(tex);
      return tex;
    }

    function createJadeStoneTexture() {
      const S = 256;
      const cv = document.createElement('canvas');
      cv.width = S; cv.height = S;
      const g = cv.getContext('2d');

      // 温润月白羊脂玉微妙色阶过渡，避免过曝死白
      const grad = g.createRadialGradient(S * 0.42, S * 0.38, 12, S * 0.5, S * 0.5, S * 0.55);
      grad.addColorStop(0.0, '#F5F0E4');
      grad.addColorStop(0.55, '#E7E0D0');
      grad.addColorStop(1.0, '#CFC6B2');
      g.fillStyle = grad;
      g.fillRect(0, 0, S, S);

      // 极淡云丝玉纹
      g.strokeStyle = 'rgba(255, 252, 245, 0.24)';
      g.lineWidth = 3;
      for (let i = 0; i < 10; i++) {
        const y = (i + 0.5) * (S / 10);
        g.beginPath();
        g.moveTo(0, y);
        g.bezierCurveTo(S * 0.33, y + Math.sin(i * 1.7) * 16, S * 0.66, y - Math.cos(i * 1.3) * 16, S, y + 6);
        g.stroke();
      }
      const tex = new THREE.CanvasTexture(cv);
      if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
      safeMarkShared(tex);
      return tex;
    }

    function createAstrolabeBoardTexture() {
      const S = 2048;
      const cv = document.createElement('canvas');
      cv.width = S; cv.height = S;
      const g = cv.getContext('2d');

      // 1. 深空靛曜石渐变底色（高对比不刺眼）
      const bgGrad = g.createRadialGradient(S / 2, S / 2, 50, S / 2, S / 2, S * 0.72);
      bgGrad.addColorStop(0.0, '#1B193C');
      bgGrad.addColorStop(0.50, '#101529');
      bgGrad.addColorStop(1.0, '#070A16');
      g.fillStyle = bgGrad;
      g.fillRect(0, 0, S, S);

      // 微弱星云氛围晕染
      const cloud1 = g.createRadialGradient(S * 0.32, S * 0.30, 10, S * 0.32, S * 0.30, S * 0.36);
      cloud1.addColorStop(0, 'rgba(139, 92, 246, 0.14)');
      cloud1.addColorStop(1, 'rgba(0, 0, 0, 0)');
      g.fillStyle = cloud1;
      g.fillRect(0, 0, S, S);

      const cloud2 = g.createRadialGradient(S * 0.70, S * 0.68, 10, S * 0.70, S * 0.68, S * 0.34);
      cloud2.addColorStop(0, 'rgba(214, 174, 102, 0.10)');
      cloud2.addColorStop(1, 'rgba(0, 0, 0, 0)');
      g.fillStyle = cloud2;
      g.fillRect(0, 0, S, S);

      // 精致微星点
      for (let i = 0; i < 160; i++) {
        const sx = ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1 * S;
        const sy = ((Math.sin(i * 78.233) * 24634.6345) % 1 + 1) % 1 * S;
        const sr = i % 5 === 0 ? 2.1 : 1.1;
        g.fillStyle = i % 4 === 0 ? 'rgba(243, 214, 146, 0.28)' : 'rgba(196, 181, 253, 0.24)';
        g.beginPath();
        g.arc(sx, sy, sr, 0, Math.PI * 2);
        g.fill();
      }

      const toPx = (u) => (0.5 + u / BOARD_W) * S;
      const minP = toPx(-7 * CELL);
      const maxP = toPx(7 * CELL);
      const span = maxP - minP;

      // 2. 低饱和星仪罗盘同心线与黄道刻度
      g.save();
      g.strokeStyle = 'rgba(182, 162, 232, 0.13)';
      g.lineWidth = 2.4;
      [span * 0.22, span * 0.43, span * 0.56].forEach(rad => {
        g.beginPath();
        g.arc(S / 2, S / 2, rad, 0, Math.PI * 2);
        g.stroke();
      });
      g.strokeStyle = 'rgba(218, 182, 114, 0.17)';
      g.setLineDash([10, 14]);
      g.beginPath();
      g.arc(S / 2, S / 2, span * 0.34, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
      for (let a = 0; a < 36; a++) {
        const ang = (a / 36) * Math.PI * 2;
        const r1 = span * 0.43 - 8;
        const r2 = span * 0.43 + (a % 3 === 0 ? 18 : 7);
        g.beginPath();
        g.moveTo(S / 2 + Math.cos(ang) * r1, S / 2 + Math.sin(ang) * r1);
        g.lineTo(S / 2 + Math.cos(ang) * r2, S / 2 + Math.sin(ang) * r2);
        g.stroke();
      }
      g.restore();

      // 3. 15×15 香槟银紫高辨识网格线
      g.strokeStyle = 'rgba(214, 200, 240, 0.48)';
      g.lineWidth = 2.5;
      for (let i = 0; i < GRID_N; i++) {
        const pos = toPx((i - 7) * CELL);
        g.beginPath(); g.moveTo(minP, pos); g.lineTo(maxP, pos); g.stroke();
        g.beginPath(); g.moveTo(pos, minP); g.lineTo(pos, maxP); g.stroke();
      }

      // 暗香槟金双框线
      g.strokeStyle = 'rgba(216, 180, 112, 0.86)';
      g.lineWidth = 5;
      g.strokeRect(minP - 8, minP - 8, span + 16, span + 16);
      g.strokeStyle = 'rgba(167, 139, 250, 0.40)';
      g.lineWidth = 2.4;
      g.strokeRect(minP - 24, minP - 24, span + 48, span + 48);

      // 4. 五大星位符文（天元 + 4 星位）
      const starCoords = [[7, 7], [3, 3], [3, 11], [11, 3], [11, 11]];
      starCoords.forEach(([r, c]) => {
        const px = toPx((c - 7) * CELL);
        const py = toPx((r - 7) * CELL);
        const isCenter = (r === 7 && c === 7);
        const rad = isCenter ? 18 : 12.5;
        const glow = g.createRadialGradient(px, py, 2, px, py, rad * 2.1);
        glow.addColorStop(0, isCenter ? 'rgba(242, 204, 122, 0.85)' : 'rgba(196, 181, 253, 0.72)');
        glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
        g.fillStyle = glow;
        g.beginPath();
        g.arc(px, py, rad * 2.1, 0, Math.PI * 2);
        g.fill();

        g.fillStyle = isCenter ? '#F3D28B' : '#DDD6FE';
        g.beginPath();
        for (let k = 0; k < 8; k++) {
          const ang = (k * Math.PI) / 4;
          const rr = k % 2 === 0 ? rad : rad * 0.40;
          const vx = px + Math.cos(ang) * rr;
          const vy = py + Math.sin(ang) * rr;
          if (k === 0) g.moveTo(vx, vy); else g.lineTo(vx, vy);
        }
        g.closePath();
        g.fill();
      });

      // 5. 四周天文坐标标号 (A..O, 15..1)
      g.font = '700 32px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = 'rgba(232, 204, 146, 0.88)';
      for (let i = 0; i < GRID_N; i++) {
        const p = toPx((i - 7) * CELL);
        g.fillText(COL_LABELS[i], p, minP - 58);
        g.fillText(COL_LABELS[i], p, maxP + 58);
        const rowNum = String(GRID_N - i);
        g.fillText(rowNum, minP - 58, p);
        g.fillText(rowNum, maxP + 58, p);
      }

      const tex = new THREE.CanvasTexture(cv);
      if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
      tex.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 8;
      safeMarkShared(tex);
      return tex;
    }

    // 256×256 高对比粗体无衬线步数标号
    function getMoveNumberTexture(num, stoneColor) {
      const key = `${stoneColor}-${num}`;
      if (numberTexCache.has(key)) return numberTexCache.get(key);
      const S = 256;
      const cv = document.createElement('canvas');
      cv.width = S; cv.height = S;
      const g = cv.getContext('2d');
      g.clearRect(0, 0, S, S);
      const fontSize = num >= 100 ? 96 : (num >= 10 ? 116 : 128);
      g.font = `800 ${fontSize}px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      if (stoneColor === 1) {
        g.fillStyle = '#F5D68E';
        g.strokeStyle = 'rgba(6, 9, 22, 0.92)';
      } else {
        g.fillStyle = '#2A1652';
        g.strokeStyle = 'rgba(248, 245, 236, 0.85)';
      }
      g.lineWidth = 12;
      g.lineJoin = 'round';
      g.strokeText(String(num), S / 2, S / 2 + 4);
      g.fillText(String(num), S / 2, S / 2 + 4);

      const tex = new THREE.CanvasTexture(cv);
      if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
      tex.anisotropy = 4;
      safeMarkShared(tex);
      numberTexCache.set(key, tex);
      return tex;
    }

    function getMoveNumberMaterial(num, stoneColor) {
      const key = `${stoneColor}-${num}`;
      if (numberMatCache.has(key)) return numberMatCache.get(key);
      const mat = safeMarkShared(new THREE.MeshBasicMaterial({
        map: getMoveNumberTexture(num, stoneColor),
        transparent: true,
        depthWrite: false
      }));
      numberMatCache.set(key, mat);
      return mat;
    }

    // 2 三角面共享径向渐变柔影接触圆盘贴图（替代百万面实时 ShadowMap）
    function createContactShadowTexture() {
      const S = 128;
      const cv = document.createElement('canvas');
      cv.width = S; cv.height = S;
      const g = cv.getContext('2d');
      const cx = S * 0.5, cy = S * 0.5;
      const grad = g.createRadialGradient(cx, cy, S * 0.04, cx, cy, S * 0.49);
      grad.addColorStop(0.0, 'rgba(2, 4, 14, 0.78)');
      grad.addColorStop(0.34, 'rgba(3, 5, 16, 0.62)');
      grad.addColorStop(0.62, 'rgba(5, 8, 22, 0.30)');
      grad.addColorStop(0.84, 'rgba(6, 10, 26, 0.09)');
      grad.addColorStop(1.0, 'rgba(6, 10, 26, 0.0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, S, S);
      const tex = new THREE.CanvasTexture(cv);
      if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
      safeMarkShared(tex);
      return tex;
    }

    // =========================================================================
    // 3. 棋盘底座（暗香槟金倒角星盘 + 四角星芒金角饰 + 星云托底）与 3D 日月星仪
    // =========================================================================
    function buildBeveledAstrolabeFrame() {
      const grp = new THREE.Group();
      const outerHalf = BOARD_W / 2 + 0.36;
      const innerHalf = BOARD_W / 2 - 0.02;

      // 带 bevel 倒角的精雕暗香槟金金属中空外框
      const frameShape = new THREE.Shape();
      frameShape.moveTo(-outerHalf, -outerHalf);
      frameShape.lineTo(outerHalf, -outerHalf);
      frameShape.lineTo(outerHalf, outerHalf);
      frameShape.lineTo(-outerHalf, outerHalf);
      frameShape.closePath();

      const hole = new THREE.Path();
      hole.moveTo(-innerHalf, -innerHalf);
      hole.lineTo(-innerHalf, innerHalf);
      hole.lineTo(innerHalf, innerHalf);
      hole.lineTo(innerHalf, -innerHalf);
      hole.closePath();
      frameShape.holes.push(hole);

      const frameGeo = new THREE.ExtrudeGeometry(frameShape, {
        depth: 0.42,
        bevelEnabled: true,
        bevelThickness: 0.08,
        bevelSize: 0.08,
        bevelSegments: 4
      });
      frameGeo.rotateX(Math.PI / 2);

      const champagneGoldMat = new THREE.MeshStandardMaterial({
        color: 0xC6A164,
        emissive: 0x3D2A0D,
        emissiveIntensity: 0.16,
        metalness: 0.88,
        roughness: 0.24,
        envMapIntensity: 1.35
      });
      const frameMesh = new THREE.Mesh(frameGeo, champagneGoldMat);
      frameMesh.position.y = 0.02;
      frameMesh.castShadow = false;
      frameMesh.receiveShadow = false;
      grp.add(frameMesh);

      // 底层阶梯暗黑曜石托座
      const plinthGeo = new THREE.BoxGeometry(BOARD_W + 1.06, 0.20, BOARD_W + 1.06);
      const plinthMat = new THREE.MeshStandardMaterial({
        color: 0x0F1328,
        metalness: 0.65,
        roughness: 0.35,
        envMapIntensity: 1.0
      });
      const plinth = new THREE.Mesh(plinthGeo, plinthMat);
      plinth.position.y = -0.46;
      plinth.castShadow = false;
      plinth.receiveShadow = false;
      grp.add(plinth);

      // 内沿极细星紫微光嵌线
      const trimMat = new THREE.MeshStandardMaterial({
        color: 0xA78BFA,
        emissive: 0x7C3AED,
        emissiveIntensity: 0.55,
        metalness: 0.6,
        roughness: 0.25
      });
      const trimHalf = BOARD_W / 2 + 0.02;
      const trimLen = BOARD_W + 0.08;
      [
        [trimLen, 0.03, 0.035, 0, 0.035, -trimHalf],
        [trimLen, 0.03, 0.035, 0, 0.035, trimHalf],
        [0.035, 0.03, trimLen, -trimHalf, 0.035, 0],
        [0.035, 0.03, trimLen, trimHalf, 0.035, 0]
      ].forEach(([w, h, d, x, y, z]) => {
        const t = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), trimMat);
        t.position.set(x, y, z);
        grp.add(t);
      });

      // 四角星芒金角饰（暗香槟金叠层星芒扣件 + 紫晶核）
      const brightGoldMat = new THREE.MeshStandardMaterial({
        color: 0xE2C182,
        emissive: 0x5B3F12,
        emissiveIntensity: 0.22,
        metalness: 0.90,
        roughness: 0.20,
        envMapIntensity: 1.45
      });
      const gemMat = new THREE.MeshStandardMaterial({
        color: 0xC4B5FD,
        emissive: 0x8B5CF6,
        emissiveIntensity: 0.85,
        metalness: 0.3,
        roughness: 0.14
      });
      const cornerPos = outerHalf + 0.02;
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
        const cGrp = new THREE.Group();
        cGrp.position.set(sx * cornerPos, 0.05, sz * cornerPos);

        // 底座八角金台
        const basePlate = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.44, 0.16, 8), champagneGoldMat);
        basePlate.rotation.y = Math.PI / 8;
        basePlate.position.y = -0.02;
        cGrp.add(basePlate);

        // 四向放射星芒金棘
        for (let k = 0; k < 4; k++) {
          const ray = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), brightGoldMat);
          ray.scale.set(2.3, 0.35, 0.45);
          ray.rotation.y = (k * Math.PI) / 4;
          ray.position.y = 0.06;
          cGrp.add(ray);
        }

        // 中央星紫晶核
        const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.125, 0), gemMat);
        gem.scale.set(1, 0.72, 1);
        gem.position.y = 0.12;
        cGrp.add(gem);

        grp.add(cGrp);
      });

      freezeStaticSubtree(grp);
      return grp;
    }

    // 3D 发光金日星体雕塑（替代 2D Sprite 贴片）
    function buildProceduralSunSculpture() {
      const grp = new THREE.Group();

      // 熔金核心球
      const coreMat = new THREE.MeshStandardMaterial({
        color: 0xFFE3A1,
        emissive: 0xD98A1C,
        emissiveIntensity: 0.92,
        metalness: 0.45,
        roughness: 0.18,
        envMapIntensity: 1.4
      });
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.36, 28, 20), coreMat);
      grp.add(core);

      // 日冕外晕辉光球
      const coronaMat = new THREE.MeshBasicMaterial({
        color: 0xF5B942,
        transparent: true,
        opacity: 0.24,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const corona = new THREE.Mesh(new THREE.SphereGeometry(0.56, 24, 16), coronaMat);
      grp.add(corona);

      // 双交错金属经纬仪小环
      const armillaMat = new THREE.MeshStandardMaterial({
        color: 0xDFBA76,
        emissive: 0x7A4F10,
        emissiveIntensity: 0.35,
        metalness: 0.88,
        roughness: 0.22
      });
      const ringA = new THREE.Mesh(new THREE.TorusGeometry(0.50, 0.022, 10, 36), armillaMat);
      ringA.rotation.set(Math.PI * 0.28, 0.35, 0);
      grp.add(ringA);

      const ringB = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.016, 10, 36), armillaMat);
      ringB.rotation.set(-Math.PI * 0.32, -0.4, Math.PI * 0.18);
      grp.add(ringB);

      // 8 枚 3D 立体金芒锥刺（四长四短）
      const rayMat = new THREE.MeshStandardMaterial({
        color: 0xF7D78C,
        emissive: 0xB86B10,
        emissiveIntensity: 0.52,
        metalness: 0.82,
        roughness: 0.22
      });
      const rayRing = new THREE.Group();
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        const isMajor = i % 2 === 0;
        const len = isMajor ? 0.34 : 0.22;
        const cone = new THREE.Mesh(new THREE.ConeGeometry(isMajor ? 0.062 : 0.046, len, 4), rayMat);
        const dist = 0.37 + len * 0.45;
        cone.position.set(Math.cos(ang) * dist, 0, Math.sin(ang) * dist);
        cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang)));
        rayRing.add(cone);
      }
      grp.add(rayRing);
      grp.userData.spinTarget = rayRing;
      return grp;
    }

    // 3D 银白立体弯月雕塑（ExtrudeGeometry bevel，替代 2D Sprite 贴片）
    function buildProceduralMoonSculpture() {
      const grp = new THREE.Group();

      // 精确构造弯月轮廓（外圆弧 + 内切凹弧）
      const moonShape = new THREE.Shape();
      const R = 0.46;
      const startAng = -Math.PI * 0.78;
      const endAng = Math.PI * 0.78;
      const steps = 28;
      for (let i = 0; i <= steps; i++) {
        const a = startAng + (endAng - startAng) * (i / steps);
        const x = Math.cos(a) * R;
        const y = Math.sin(a) * R;
        if (i === 0) moonShape.moveTo(x, y);
        else moonShape.lineTo(x, y);
      }
      // 内凹弧线
      const innerSteps = 22;
      for (let i = innerSteps; i >= 0; i--) {
        const t = i / innerSteps;
        const a = startAng + (endAng - startAng) * t;
        const x = Math.cos(a) * R * 0.72 + 0.17;
        const y = Math.sin(a) * R * 0.84;
        moonShape.lineTo(x, y);
      }
      moonShape.closePath();

      const moonGeo = new THREE.ExtrudeGeometry(moonShape, {
        depth: 0.10,
        bevelEnabled: true,
        bevelThickness: 0.065,
        bevelSize: 0.052,
        bevelSegments: 4
      });
      moonGeo.center();

      const moonMat = new THREE.MeshStandardMaterial({
        color: 0xE7ECFF,
        emissive: 0x5B21B6,
        emissiveIntensity: 0.28,
        metalness: 0.78,
        roughness: 0.18,
        envMapIntensity: 1.45
      });
      const moonMesh = new THREE.Mesh(moonGeo, moonMat);
      moonMesh.rotation.set(0.24, 0.15, 0.22);
      grp.add(moonMesh);

      // 环绕月仪的倾斜星紫金属细环
      const orbitRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.56, 0.016, 10, 36),
        new THREE.MeshStandardMaterial({
          color: 0xC4B5FD,
          emissive: 0x7C3AED,
          emissiveIntensity: 0.55,
          metalness: 0.8,
          roughness: 0.22
        })
      );
      orbitRing.rotation.set(Math.PI * 0.36, -0.25, 0);
      grp.add(orbitRing);

      // 2 颗伴月星晶
      const starMat = new THREE.MeshStandardMaterial({
        color: 0xF5F3FF,
        emissive: 0xA855F7,
        emissiveIntensity: 0.85,
        metalness: 0.5,
        roughness: 0.18
      });
      const star1 = new THREE.Mesh(new THREE.OctahedronGeometry(0.08, 0), starMat);
      star1.position.set(0.28, 0.16, 0.18);
      grp.add(star1);
      const star2 = new THREE.Mesh(new THREE.OctahedronGeometry(0.055, 0), starMat);
      star2.position.set(0.42, -0.10, -0.14);
      grp.add(star2);

      // 柔和紫银月晕
      const moonAura = new THREE.Mesh(
        new THREE.SphereGeometry(0.50, 20, 14),
        new THREE.MeshBasicMaterial({
          color: 0xA78BFA,
          transparent: true,
          opacity: 0.14,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      grp.add(moonAura);

      return grp;
    }

    // 3D 镂空星仪双环（外环 R=12.55 金日，内环 R=11.45 银月，环抱精雕星盘四角不穿模）
    function buildAstrolabeRings() {
      const R_OUTER = 12.55;
      const R_OUTER_SUB = 12.22;
      const R_INNER = 11.45;
      const R_INNER_SUB = 11.16;

      // 1) 外环：暗香槟金镂空双环 + 12 径向星仪桁桥 + 6 颗立体金星 + 3D 发光金日
      yellowRingGroup = new THREE.Group();
      yellowRingGroup.position.y = -0.16;

      const goldRingMat = new THREE.MeshStandardMaterial({
        color: 0xD2AC6E,
        emissive: 0x5C3D0E,
        emissiveIntensity: 0.24,
        metalness: 0.88,
        roughness: 0.24,
        envMapIntensity: 1.35
      });
      const goldSubMat = new THREE.MeshStandardMaterial({
        color: 0xA8854C,
        emissive: 0x3D2608,
        emissiveIntensity: 0.18,
        metalness: 0.86,
        roughness: 0.28
      });

      const outerMain = new THREE.Mesh(new THREE.TorusGeometry(R_OUTER, 0.052, 12, 112), goldRingMat);
      outerMain.rotation.x = Math.PI / 2;
      yellowRingGroup.add(outerMain);

      const outerSub = new THREE.Mesh(new THREE.TorusGeometry(R_OUTER_SUB, 0.024, 10, 112), goldSubMat);
      outerSub.rotation.x = Math.PI / 2;
      yellowRingGroup.add(outerSub);

      // 12 根镂空星仪径向桁桥
      const bridgeGeoOut = new THREE.BoxGeometry(0.036, 0.036, R_OUTER - R_OUTER_SUB);
      for (let i = 0; i < 12; i++) {
        const ang = (i / 12) * Math.PI * 2;
        const midR = (R_OUTER + R_OUTER_SUB) * 0.5;
        const br = new THREE.Mesh(bridgeGeoOut, goldSubMat);
        br.position.set(Math.cos(ang) * midR, 0, Math.sin(ang) * midR);
        br.rotation.y = -ang + Math.PI / 2;
        yellowRingGroup.add(br);
      }

      const pipGoldMat = new THREE.MeshStandardMaterial({
        color: 0xFCE3A6,
        emissive: 0xC68A1E,
        emissiveIntensity: 0.55,
        metalness: 0.78,
        roughness: 0.22
      });
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        const pip = new THREE.Mesh(new THREE.OctahedronGeometry(0.115, 0), pipGoldMat);
        pip.position.set(Math.cos(ang) * R_OUTER, 0.02, Math.sin(ang) * R_OUTER);
        yellowRingGroup.add(pip);
      }

      const sunAng = -Math.PI * 0.68;
      sunMountGroup = new THREE.Group();
      sunMountGroup.position.set(Math.cos(sunAng) * R_OUTER, 0.08, Math.sin(sunAng) * R_OUTER);
      sunMountGroup.rotation.y = -sunAng;
      sunCoreSpinGroup = buildProceduralSunSculpture();
      sunMountGroup.add(sunCoreSpinGroup);
      yellowRingGroup.add(sunMountGroup);
      boardGroup.add(yellowRingGroup);

      // 2) 内环：星紫银镂空双环 + 12 径向桁桥 + 6 颗星紫晶标 + 3D 银白立体弯月雕塑
      purpleRingGroup = new THREE.Group();
      purpleRingGroup.position.y = -0.22;

      const violetRingMat = new THREE.MeshStandardMaterial({
        color: 0xB497F5,
        emissive: 0x5B21B6,
        emissiveIntensity: 0.36,
        metalness: 0.78,
        roughness: 0.24,
        envMapIntensity: 1.25
      });
      const violetSubMat = new THREE.MeshStandardMaterial({
        color: 0x8B6FD1,
        emissive: 0x4C1D95,
        emissiveIntensity: 0.28,
        metalness: 0.74,
        roughness: 0.30
      });

      const innerMain = new THREE.Mesh(new THREE.TorusGeometry(R_INNER, 0.042, 12, 104), violetRingMat);
      innerMain.rotation.x = Math.PI / 2;
      purpleRingGroup.add(innerMain);

      const innerSub = new THREE.Mesh(new THREE.TorusGeometry(R_INNER_SUB, 0.020, 10, 104), violetSubMat);
      innerSub.rotation.x = Math.PI / 2;
      purpleRingGroup.add(innerSub);

      const bridgeGeoIn = new THREE.BoxGeometry(0.030, 0.030, R_INNER - R_INNER_SUB);
      for (let i = 0; i < 12; i++) {
        const ang = (i / 12) * Math.PI * 2 + Math.PI / 12;
        const midR = (R_INNER + R_INNER_SUB) * 0.5;
        const br = new THREE.Mesh(bridgeGeoIn, violetSubMat);
        br.position.set(Math.cos(ang) * midR, 0, Math.sin(ang) * midR);
        br.rotation.y = -ang + Math.PI / 2;
        purpleRingGroup.add(br);
      }

      const pipVioletMat = new THREE.MeshStandardMaterial({
        color: 0xE9D5FF,
        emissive: 0x8B5CF6,
        emissiveIntensity: 0.65,
        metalness: 0.65,
        roughness: 0.2
      });
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2 + Math.PI / 6;
        const pip = new THREE.Mesh(new THREE.OctahedronGeometry(0.095, 0), pipVioletMat);
        pip.position.set(Math.cos(ang) * R_INNER, 0.02, Math.sin(ang) * R_INNER);
        purpleRingGroup.add(pip);
      }

      const moonAng = -Math.PI * 0.26;
      moonMountGroup = new THREE.Group();
      moonMountGroup.position.set(Math.cos(moonAng) * R_INNER, 0.08, Math.sin(moonAng) * R_INNER);
      moonMountGroup.rotation.y = -moonAng;
      moonSculptGroup = buildProceduralMoonSculpture();
      moonMountGroup.add(moonSculptGroup);
      purpleRingGroup.add(moonMountGroup);
      boardGroup.add(purpleRingGroup);

      // 冻结双环内部静止子部件的局部矩阵（保留外环/内环与日月自转动态更新）
      const freezeStaticRingChildren = (ringGrp, dynamicSkip) => {
        if (!ringGrp) return;
        ringGrp.children.forEach(ch => {
          if (ch === dynamicSkip) {
            ch.matrixAutoUpdate = false;
            ch.updateMatrix();
          } else {
            freezeStaticSubtree(ch);
          }
        });
      };
      freezeStaticRingChildren(yellowRingGroup, sunMountGroup);
      freezeStaticRingChildren(purpleRingGroup, moonMountGroup);
    }

    // =========================================================================
    // 4. 棋子系统（温润月白玉石白子 & 高光黑曜紫芒黑子 + 外部 GLB 无缝替换）
    // =========================================================================
    function ensureSharedStoneAssets() {
      if (sharedStoneAssets.initialized || typeof THREE === 'undefined') return;
      sharedStoneAssets.jadeTex = createJadeStoneTexture();

      // 高分段围棋扁球 & 共享 2 三角面接触柔影圆盘 / 步数标号 / 星尘几何
      sharedStoneAssets.coreGeo = safeMarkShared(new THREE.SphereGeometry(0.288, 32, 20));
      sharedStoneAssets.ringGeo = safeMarkShared(new THREE.TorusGeometry(0.282, 0.015, 10, 36));
      sharedStoneAssets.numGeo = safeMarkShared(new THREE.PlaneGeometry(0.35, 0.35));
      sharedStoneAssets.contactShadowGeo = safeMarkShared(new THREE.PlaneGeometry(0.86, 0.86, 1, 1));
      sharedStoneAssets.contactShadowTex = createContactShadowTexture();
      sharedStoneAssets.contactShadowMat = safeMarkShared(new THREE.MeshBasicMaterial({
        map: sharedStoneAssets.contactShadowTex,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      }));
      sharedStoneAssets.sparkGeo = safeMarkShared(new THREE.OctahedronGeometry(0.042, 0));

      // 黑子：高光黑曜石（镜面感 + 星紫环境反射）
      sharedStoneAssets.blackMat = safeMarkShared(new THREE.MeshStandardMaterial({
        color: 0x101322,
        emissive: 0x1E1042,
        emissiveIntensity: 0.16,
        roughness: 0.14,
        metalness: 0.44,
        envMapIntensity: 1.38
      }));

      // 白子：温润月白羊脂玉（消灭刺眼死白过曝）
      sharedStoneAssets.whiteMat = safeMarkShared(new THREE.MeshStandardMaterial({
        color: 0xEFEAE0,
        map: sharedStoneAssets.jadeTex,
        emissive: 0x261E14,
        emissiveIntensity: 0.04,
        roughness: 0.22,
        metalness: 0.06,
        envMapIntensity: 0.92
      }));

      // 细巧腰环
      sharedStoneAssets.blackRingMat = safeMarkShared(new THREE.MeshStandardMaterial({
        color: 0xB88CFA,
        emissive: 0x7C3AED,
        emissiveIntensity: 0.62,
        roughness: 0.20,
        metalness: 0.72,
        envMapIntensity: 1.3
      }));

      sharedStoneAssets.whiteRingMat = safeMarkShared(new THREE.MeshStandardMaterial({
        color: 0xD8B878,
        emissive: 0x6A4A14,
        emissiveIntensity: 0.20,
        roughness: 0.22,
        metalness: 0.85,
        envMapIntensity: 1.3
      }));

      sharedStoneAssets.initialized = true;
    }

    function buildStoneBodyNode(color) {
      ensureSharedStoneAssets();
      const isBlack = color === 1;
      const extTemplate = isBlack ? externalAssets.stoneBlackTemplate : externalAssets.stoneWhiteTemplate;
      if (extTemplate) {
        const clone = extTemplate.clone(true);
        clone.userData.isStoneBody = true;
        return clone;
      }

      const body = new THREE.Group();
      body.userData.isStoneBody = true;

      const coreMesh = new THREE.Mesh(
        sharedStoneAssets.coreGeo,
        isBlack ? sharedStoneAssets.blackMat : sharedStoneAssets.whiteMat
      );
      coreMesh.scale.set(1, 0.45, 1);
      coreMesh.castShadow = false;
      coreMesh.receiveShadow = false;
      body.add(coreMesh);

      const eqRing = new THREE.Mesh(
        sharedStoneAssets.ringGeo,
        isBlack ? sharedStoneAssets.blackRingMat : sharedStoneAssets.whiteRingMat
      );
      eqRing.rotation.x = Math.PI / 2;
      body.add(eqRing);

      return body;
    }

    function createContactShadowMesh() {
      ensureSharedStoneAssets();
      const shadowMesh = new THREE.Mesh(sharedStoneAssets.contactShadowGeo, sharedStoneAssets.contactShadowMat);
      shadowMesh.rotation.x = -Math.PI / 2;
      shadowMesh.position.set(-0.04, 0.003 - 1.32, -0.05);
      shadowMesh.scale.setScalar(0.72);
      shadowMesh.renderOrder = 1;
      shadowMesh.userData.isContactShadow = true;
      return shadowMesh;
    }

    function initContactShadowBatch() {
      if (contactShadowInstBatch || !instancedStonesGroup || typeof THREE === 'undefined' || typeof THREE.InstancedMesh !== 'function') return;
      ensureSharedStoneAssets();
      const maxCount = GRID_N * GRID_N;
      const instMesh = new THREE.InstancedMesh(sharedStoneAssets.contactShadowGeo, sharedStoneAssets.contactShadowMat, maxCount);
      instMesh.count = 0;
      instMesh.castShadow = false;
      instMesh.receiveShadow = false;
      instMesh.frustumCulled = false;
      instMesh.renderOrder = 1;
      instMesh.matrixAutoUpdate = false;
      instMesh.updateMatrix();
      safeMarkShared(instMesh);
      instancedStonesGroup.add(instMesh);
      contactShadowInstBatch = { instMesh, maxCount };
    }

    // 探测定制黑白子是否为单 Mesh：满足条件时启用 GPU InstancedMesh（1 DrawCall 批量绘制同色所有已落稳棋子）
    function initStoneInstancedBatch(color, templateWrap) {
      if (!templateWrap || !instancedStonesGroup || typeof THREE === 'undefined' || typeof THREE.InstancedMesh !== 'function') return null;
      templateWrap.updateMatrixWorld(true);
      const meshes = [];
      templateWrap.traverse(n => {
        if (n.isMesh) meshes.push(n);
      });
      if (meshes.length !== 1) return null;
      const singleMesh = meshes[0];
      if (!singleMesh.geometry || !singleMesh.material || Array.isArray(singleMesh.material)) return null;

      // 若此前已有旧批次，先安全移除（不释放共享几何体与材质）
      if (instancedStoneBatches[color] && instancedStoneBatches[color].instMesh) {
        instancedStonesGroup.remove(instancedStoneBatches[color].instMesh);
      }

      const maxCount = GRID_N * GRID_N;
      const instMesh = new THREE.InstancedMesh(singleMesh.geometry, singleMesh.material, maxCount);
      instMesh.count = 0;
      instMesh.castShadow = false;
      instMesh.receiveShadow = false;
      instMesh.frustumCulled = false;
      instMesh.matrixAutoUpdate = false;
      instMesh.updateMatrix();
      safeMarkShared(instMesh);
      instancedStonesGroup.add(instMesh);

      const batch = {
        instMesh,
        localMatrix: singleMesh.matrixWorld.clone(),
        maxCount
      };
      instancedStoneBatches[color] = batch;
      return batch;
    }

    function rebuildStoneInstancedBatch(color) {
      const batch = instancedStoneBatches[color];
      if (!batch || !batch.instMesh || !instTmpMat) return;
      let idx = 0;
      for (let i = 0; i < moveHistory.length; i++) {
        const m = moveHistory[i];
        if (!m || !m.dropDone || m.color !== color || !m.mesh) continue;
        if (idx >= batch.maxCount) break;
        m.mesh.updateMatrix();
        instTmpMat.multiplyMatrices(m.mesh.matrix, batch.localMatrix);
        batch.instMesh.setMatrixAt(idx, instTmpMat);
        idx++;
      }
      batch.instMesh.count = idx;
      batch.instMesh.instanceMatrix.needsUpdate = true;
    }

    function rebuildContactShadowBatch() {
      if (!contactShadowInstBatch || !contactShadowInstBatch.instMesh || !instTmpMat || !shDummyPos || !shDummyQuat || !shDummyScale) return;
      let idx = 0;
      for (let i = 0; i < moveHistory.length; i++) {
        const m = moveHistory[i];
        if (!m || !m.dropDone || !m.mesh) continue;
        if (idx >= contactShadowInstBatch.maxCount) break;
        const sc = m.winElevated ? 1.06 : 1.0;
        shDummyPos.set(m.mesh.position.x - 0.04, 0.003, m.mesh.position.z - 0.05);
        shDummyScale.set(sc, sc, 1);
        instTmpMat.compose(shDummyPos, shDummyQuat, shDummyScale);
        contactShadowInstBatch.instMesh.setMatrixAt(idx, instTmpMat);
        idx++;
      }
      contactShadowInstBatch.instMesh.count = idx;
      contactShadowInstBatch.instMesh.instanceMatrix.needsUpdate = true;
    }

    function finalizeSettledStone(m) {
      if (!m || !m.mesh) return;
      const grp = m.mesh;
      const shNode = grp.userData && grp.userData.contactShadowNode;
      const bodyNode = grp.userData && grp.userData.bodyNode;

      if (contactShadowInstBatch) {
        if (shNode && shNode.parent === grp) grp.remove(shNode);
        grp.userData.contactShadowNode = null;
      } else if (shNode) {
        if (m.winElevated) {
          shNode.position.set(-0.04, (0.003 - grp.position.y) / Math.max(0.01, grp.scale.y), -0.05);
          shNode.scale.setScalar(0.95);
        } else {
          shNode.position.set(-0.04, -0.137, -0.05);
          shNode.scale.setScalar(1.0);
        }
      }

      if (instancedStoneBatches[m.color]) {
        if (bodyNode && bodyNode.parent === grp) grp.remove(bodyNode);
        grp.userData.bodyNode = null;
      }

      freezeStaticSubtree(grp);
      if (instancedStoneBatches[m.color]) rebuildStoneInstancedBatch(m.color);
      if (contactShadowInstBatch) rebuildContactShadowBatch();
    }

    function createStoneGroup(color, moveNum) {
      ensureSharedStoneAssets();
      const grp = new THREE.Group();
      grp.userData.stoneColor = color;
      grp.userData.moveNum = moveNum;

      const body = buildStoneBodyNode(color);
      grp.add(body);
      grp.userData.bodyNode = body;

      const contactShadow = createContactShadowMesh();
      grp.add(contactShadow);
      grp.userData.contactShadowNode = contactShadow;

      if (moveNum > 0) {
        const numMat = getMoveNumberMaterial(moveNum, color);
        const numPlane = new THREE.Mesh(sharedStoneAssets.numGeo, numMat);
        numPlane.rotation.x = -Math.PI / 2;
        numPlane.position.y = 0.122;
        numPlane.visible = cfg.showNumbers;
        numPlane.userData.isNumLabel = true;
        grp.add(numPlane);
        grp.userData.numPlaneNode = numPlane;
      }
      return grp;
    }

    function hotSwapExistingStones(targetColor) {
      const settledMap = new Map();
      for (let i = 0; i < moveHistory.length; i++) {
        const mv = moveHistory[i];
        if (mv && mv.color === targetColor) settledMap.set(`${mv.r},${mv.c}`, mv);
      }
      const useInstanced = !!instancedStoneBatches[targetColor];

      stoneMeshes.forEach((grp, key) => {
        if (!grp || grp.userData.stoneColor !== targetColor) return;
        for (let i = grp.children.length - 1; i >= 0; i--) {
          const ch = grp.children[i];
          if (ch.userData && ch.userData.isStoneBody) {
            grp.remove(ch);
            safeDispose(ch);
          }
        }
        const mv = settledMap.get(key);
        if (useInstanced && mv && mv.dropDone) {
          grp.userData.bodyNode = null;
          freezeStaticSubtree(grp);
        } else {
          const newBody = buildStoneBodyNode(targetColor);
          grp.add(newBody);
          grp.userData.bodyNode = newBody;
          if (mv && mv.dropDone) freezeStaticSubtree(grp);
        }
      });

      if (useInstanced) {
        rebuildStoneInstancedBatch(targetColor);
      }
    }

    // =========================================================================
    // 5. 外部精美模型 / 360° 全景天空一键静默探测与无缝替换（0 控制台报错）
    // =========================================================================
    function normalizeExternalModel(root, targetSpan, alignBottomY) {
      const wrap = new THREE.Group();
      const box = new THREE.Box3().setFromObject(root);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const maxDim = Math.max(size.x, size.y, size.z, 0.0001);
      const scale = targetSpan / maxDim;
      root.scale.multiplyScalar(scale);

      box.setFromObject(root);
      box.getCenter(center);
      root.position.x -= center.x;
      root.position.z -= center.z;
      if (alignBottomY !== null && alignBottomY !== undefined) {
        root.position.y += (alignBottomY - box.min.y);
      } else {
        root.position.y -= center.y;
      }

      root.traverse(n => {
        if (n.isMesh) {
          n.castShadow = false;
          n.receiveShadow = false;
          if (n.material) {
            const mats = Array.isArray(n.material) ? n.material : [n.material];
            mats.forEach(m => {
              if (m && typeof m.envMapIntensity === 'number') {
                m.envMapIntensity = Math.max(m.envMapIntensity, 1.15);
              }
            });
          }
        }
      });
      wrap.add(root);
      safeMarkShared(wrap);
      return wrap;
    }

    async function silentLoadGlbAsset(url, embeddedKey) {
      if (typeof THREE === 'undefined' || typeof THREE.GLTFLoader !== 'function') return null;

      // 优先检查可选离线预置数据包（零网络请求）
      const embeddedPool = window.__ZLL_GOMOKU_ASSETS__ || null;
      if (embeddedPool && embeddedPool[embeddedKey]) {
        try {
          const b64 = embeddedPool[embeddedKey];
          const binStr = atob(b64.indexOf(',') >= 0 ? b64.split(',')[1] : b64);
          const bytes = new Uint8Array(binStr.length);
          for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
          return await new Promise((resolve) => {
            const loader = new THREE.GLTFLoader();
            loader.parse(bytes.buffer, '', (gltf) => resolve(gltf && gltf.scene ? gltf.scene : null), () => resolve(null));
          });
        } catch (_) {
          return null;
        }
      }

      // 仅在 http/https 下静默探测；file:// 下避免触发 CORS 控制台报错
      if (location.protocol !== 'http:' && location.protocol !== 'https:') return null;

      try {
        const res = await fetch(url, { method: 'GET', cache: 'no-cache' });
        if (!res || !res.ok) return null;
        const buf = await res.arrayBuffer();
        if (!buf || buf.byteLength < 12) return null;
        return await new Promise((resolve) => {
          const loader = new THREE.GLTFLoader();
          loader.parse(buf, '', (gltf) => resolve(gltf && gltf.scene ? gltf.scene : null), () => resolve(null));
        });
      } catch (_) {
        return null;
      }
    }

    async function silentLoadSkyboxTexture(url) {
      if (location.protocol !== 'http:' && location.protocol !== 'https:') return null;
      try {
        const res = await fetch(url, { method: 'GET', cache: 'no-cache' });
        if (!res || !res.ok) return null;
        const blob = await res.blob();
        const objUrl = URL.createObjectURL(blob);
        return await new Promise((resolve) => {
          const img = new Image();
          img.onload = () => {
            try {
              const tex = new THREE.Texture(img);
              tex.needsUpdate = true;
              tex.mapping = THREE.EquirectangularReflectionMapping;
              if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
              safeMarkShared(tex);
              URL.revokeObjectURL(objUrl);
              resolve(tex);
            } catch (_) {
              URL.revokeObjectURL(objUrl);
              resolve(null);
            }
          };
          img.onerror = () => {
            URL.revokeObjectURL(objUrl);
            resolve(null);
          };
          img.src = objUrl;
        });
      } catch (_) {
        return null;
      }
    }

    function probeAndMountExternalAssets() {
      if (externalAssets.probed) return;
      externalAssets.probed = true;

      // 1. 定制星盘底座（精确内框 11.55 套住 11.6 棋盘面，中央凹槽顶面精准下沉至 Y=-0.028 不遮挡棋格与棋子）
      silentLoadGlbAsset(EXTERNAL_ASSET_PATHS.boardBase, 'boardBase').then((model) => {
        if (!model || !externalBoardAnchor) return;
        const wrap = new THREE.Group();
        const box = new THREE.Box3().setFromObject(model);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        const targetOuterW = 16.15;
        const sxz = targetOuterW / Math.max(size.x, size.z, 0.0001);
        const sy = sxz * 0.40;
        model.scale.set(sxz, sy, sxz);
        box.setFromObject(model);
        box.getSize(size);
        box.getCenter(center);
        model.position.x -= center.x;
        model.position.z -= center.z;
        // 实测凹槽托盘顶面位于模型总高的 66.5% 处，将其精准沉降至 Y = -0.028（紧贴棋盘面下方）
        const trayTopLocalY = box.min.y + size.y * 0.665;
        model.position.y += (-0.028 - trayTopLocalY);
        model.traverse(n => {
          if (n.isMesh) {
            n.castShadow = false;
            n.receiveShadow = false;
            if (n.material) {
              const mats = Array.isArray(n.material) ? n.material : [n.material];
              mats.forEach(m => {
                if (m && typeof m.envMapIntensity === 'number') {
                  m.envMapIntensity = Math.min(Math.max(m.envMapIntensity, 0.85), 1.15);
                }
              });
            }
          }
        });
        wrap.add(model);
        safeMarkShared(wrap);
        externalBoardAnchor.add(wrap);
        freezeStaticSubtree(wrap);
        externalBoardAnchor.updateMatrixWorld(true);
        if (proceduralFrameGroup) proceduralFrameGroup.visible = false;
        externalAssets.boardBase = true;
      });

      // 2. 定制黑子（直径 0.62、精准围棋厚度 0.245，落地贴盘且顶面留位给步数标号）
      function normalizeStoneGlb(model) {
        const wrap = new THREE.Group();
        const box = new THREE.Box3().setFromObject(model);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        const sxz = 0.62 / Math.max(size.x, size.z, 0.0001);
        const sy = 0.245 / Math.max(size.y, 0.0001);
        model.scale.set(sxz, sy, sxz);
        box.setFromObject(model);
        box.getCenter(center);
        model.position.x -= center.x;
        model.position.z -= center.z;
        model.position.y += (-0.135 - box.min.y);
        model.traverse(n => {
          if (n.isMesh) {
            n.castShadow = false;
            n.receiveShadow = false;
            if (n.material) {
              const mats = Array.isArray(n.material) ? n.material : [n.material];
              mats.forEach(m => {
                if (m && typeof m.envMapIntensity === 'number') {
                  m.envMapIntensity = Math.max(m.envMapIntensity, 1.1);
                }
              });
            }
          }
        });
        wrap.add(model);
        wrap.updateMatrixWorld(true);
        safeMarkShared(wrap);
        return wrap;
      }

      silentLoadGlbAsset(EXTERNAL_ASSET_PATHS.stoneBlack, 'stoneBlack').then((model) => {
        if (!model) return;
        externalAssets.stoneBlackTemplate = normalizeStoneGlb(model);
        externalAssets.stoneBlack = true;
        initStoneInstancedBatch(1, externalAssets.stoneBlackTemplate);
        hotSwapExistingStones(1);
      });

      // 3. 定制白子
      silentLoadGlbAsset(EXTERNAL_ASSET_PATHS.stoneWhite, 'stoneWhite').then((model) => {
        if (!model) return;
        externalAssets.stoneWhiteTemplate = normalizeStoneGlb(model);
        externalAssets.stoneWhite = true;
        initStoneInstancedBatch(2, externalAssets.stoneWhiteTemplate);
        hotSwapExistingStones(2);
      });

      // 4. 定制 3D 日仪
      silentLoadGlbAsset(EXTERNAL_ASSET_PATHS.sunOrb, 'sunOrb').then((model) => {
        if (!model || !sunMountGroup) return;
        const norm = normalizeExternalModel(model, 2.05, null);
        if (sunCoreSpinGroup) {
          sunMountGroup.remove(sunCoreSpinGroup);
          safeDispose(sunCoreSpinGroup);
        }
        sunCoreSpinGroup = norm;
        sunMountGroup.add(norm);
        externalAssets.sunOrb = true;
      });

      // 5. 定制 3D 月仪
      silentLoadGlbAsset(EXTERNAL_ASSET_PATHS.moonOrb, 'moonOrb').then((model) => {
        if (!model || !moonMountGroup) return;
        const norm = normalizeExternalModel(model, 1.92, null);
        norm.rotation.y = Math.PI / 2;
        if (moonSculptGroup) {
          moonMountGroup.remove(moonSculptGroup);
          safeDispose(moonSculptGroup);
        }
        moonSculptGroup = norm;
        moonMountGroup.add(norm);
        externalAssets.moonOrb = true;
      });

      // 6. 可选 360° 占星全景天空盒（仅在显式配置路径时加载，默认直走程序化高品质星空，零 404）
      if (EXTERNAL_ASSET_PATHS.skybox) {
        silentLoadSkyboxTexture(EXTERNAL_ASSET_PATHS.skybox).then((tex) => {
          if (!tex || !scene) return;
          if (skyboxMesh) {
            scene.remove(skyboxMesh);
            safeDispose(skyboxMesh);
          }
          const skyGeo = new THREE.SphereGeometry(78, 48, 32);
          const skyMat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, depthWrite: false });
          skyboxMesh = new THREE.Mesh(skyGeo, skyMat);
          skyboxMesh.renderOrder = -10;
          skyboxMesh.matrixAutoUpdate = false;
          skyboxMesh.updateMatrix();
          scene.add(skyboxMesh);
          applyEnvironmentFromTexture(tex);
          const bgEl = document.getElementById('gomoku-scenic-bg');
          if (bgEl) bgEl.classList.add('has-3d-skybox');
          externalAssets.skybox = true;
        });
      }
    }

    // =========================================================================
    // 6. 3D 舞台初始化（PMREM + ACESFilmic + 十字星轨瞄准线）
    // =========================================================================
    function ensureStageInitialized() {
      const stageEl = document.getElementById('gomoku-3d-stage');
      if (!stageEl || typeof THREE === 'undefined') return;
      if (renderer && scene) {
        onResize();
        startRenderLoop();
        return;
      }

      const w = stageEl.clientWidth || window.innerWidth;
      const h = stageEl.clientHeight || window.innerHeight;

      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(43, w / h, 0.1, 160);

      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
      renderer.setSize(w, h);
      renderer.shadowMap.enabled = false;
      renderer.shadowMap.autoUpdate = false;
      if (THREE.ACESFilmicToneMapping !== undefined) {
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.06;
      }
      if (THREE.sRGBEncoding !== undefined) {
        renderer.outputEncoding = THREE.sRGBEncoding;
      }

      stageEl.innerHTML = '';
      stageEl.appendChild(renderer.domElement);

      // 程序化深空星云环境反射贴图 (PMREM)
      const procEnvTex = buildProceduralNebulaEnvTexture();
      applyEnvironmentFromTexture(procEnvTex);
      procEnvTex.dispose();

      // 高级立体三点光影体系（压低 AmbientLight 至 0.41，告别塑料平光；关闭实时 ShadowMap 改用共享接触柔影）
      scene.add(new THREE.AmbientLight(0xDCD6F7, 0.41));

      keyLight = new THREE.DirectionalLight(0xFFE7BD, 1.28); // 暖香槟金主光
      keyLight.position.set(9, 17, 11);
      keyLight.castShadow = false;
      scene.add(keyLight);

      applyQualitySettings(true);

      const rimLight = new THREE.DirectionalLight(0xA78BFA, 0.94); // 冷星紫背光 Rim Light
      rimLight.position.set(-11, 8, -12);
      scene.add(rimLight);

      const warmFill = new THREE.PointLight(0xF5D28E, 0.50, 34);
      warmFill.position.set(10, 4.5, 8);
      scene.add(warmFill);

      const violetUnder = new THREE.PointLight(0x7C3AED, 0.56, 32);
      violetUnder.position.set(-8, 3.2, -9);
      scene.add(violetUnder);

      // 星盘主体根组（静态根节点冻结矩阵，子动态节点仍独立更新）
      boardGroup = new THREE.Group();
      boardGroup.matrixAutoUpdate = false;
      boardGroup.updateMatrix();
      scene.add(boardGroup);

      // 棋盘精确交互顶面（关闭实时阴影接收并冻结静态矩阵）
      const slabGeo = new THREE.BoxGeometry(BOARD_W, 0.40, BOARD_W);
      const topTex = createAstrolabeBoardTexture();
      const sideMat = new THREE.MeshStandardMaterial({
        color: 0x131730,
        roughness: 0.36,
        metalness: 0.55,
        envMapIntensity: 1.0
      });
      const topMat = new THREE.MeshStandardMaterial({
        map: topTex,
        roughness: 0.30,
        metalness: 0.24,
        envMapIntensity: 1.05
      });
      const slabMesh = new THREE.Mesh(slabGeo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
      slabMesh.position.y = -0.20;
      slabMesh.castShadow = false;
      slabMesh.receiveShadow = false;
      slabMesh.matrixAutoUpdate = false;
      slabMesh.updateMatrix();
      boardGroup.add(slabMesh);

      // 暗香槟金倒角外框 + 四角星芒金角饰
      proceduralFrameGroup = buildBeveledAstrolabeFrame();
      boardGroup.add(proceduralFrameGroup);

      externalBoardAnchor = new THREE.Group();
      externalBoardAnchor.matrixAutoUpdate = false;
      externalBoardAnchor.updateMatrix();
      boardGroup.add(externalBoardAnchor);

      // 底部柔和星云光环托底
      const haloTex = createNebulaFloorHaloTexture();
      nebulaHaloMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(22.4, 22.4),
        new THREE.MeshBasicMaterial({
          map: haloTex,
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      nebulaHaloMesh.rotation.x = -Math.PI / 2;
      nebulaHaloMesh.position.y = -0.58;
      boardGroup.add(nebulaHaloMesh);

      // 3D 镂空星仪双环 + 3D 发光金日 & 3D 银白立体弯月雕塑
      buildAstrolabeRings();

      // 背景 0.6 倍速角色星辉流星画布
      initMeteorCanvas();
      resetMeteorScheduler(performance.now());

      // 逻辑分组
      stonesGroup = new THREE.Group();
      stonesGroup.matrixAutoUpdate = false;
      stonesGroup.updateMatrix();
      instancedStonesGroup = new THREE.Group();
      instancedStonesGroup.matrixAutoUpdate = false;
      instancedStonesGroup.updateMatrix();
      resonanceGroup = new THREE.Group();
      fxGroup = new THREE.Group();
      boardGroup.add(instancedStonesGroup);
      boardGroup.add(stonesGroup);
      boardGroup.add(resonanceGroup);
      boardGroup.add(fxGroup);

      // 最后一步双环微光标记
      lastMoveRing = new THREE.Mesh(
        new THREE.RingGeometry(0.35, 0.43, 36),
        new THREE.MeshBasicMaterial({
          color: 0xF3D08B,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.92,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      lastMoveRing.rotation.x = -Math.PI / 2;
      lastMoveRing.position.y = 0.022;
      lastMoveRing.visible = false;
      boardGroup.add(lastMoveRing);

      // 纵横微光十字星轨瞄准线（远端行也绝不点错格）
      const spanLen = (GRID_N - 1) * CELL + 0.36;
      crosshairGroup = new THREE.Group();
      const crossMatH = new THREE.MeshBasicMaterial({
        color: 0xC4B5FD,
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const crossMatV = crossMatH.clone();
      crossLineH = new THREE.Mesh(new THREE.PlaneGeometry(spanLen, 0.042), crossMatH);
      crossLineH.rotation.x = -Math.PI / 2;
      crossLineH.position.y = 0.014;
      crossLineV = new THREE.Mesh(new THREE.PlaneGeometry(0.042, spanLen), crossMatV);
      crossLineV.rotation.x = -Math.PI / 2;
      crossLineV.position.y = 0.015;

      // 交叉点亮芯短准星
      const tickMat = new THREE.MeshBasicMaterial({
        color: 0xFFFFFF,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      crossTickH = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.026), tickMat);
      crossTickH.rotation.x = -Math.PI / 2;
      crossTickH.position.y = 0.018;
      crossTickV = new THREE.Mesh(new THREE.PlaneGeometry(0.026, 0.84), tickMat);
      crossTickV.rotation.x = -Math.PI / 2;
      crossTickV.position.y = 0.019;

      crosshairGroup.add(crossLineH, crossLineV, crossTickH, crossTickV);
      crosshairGroup.visible = false;
      boardGroup.add(crosshairGroup);

      // 鼠标瞄准幽灵星子预览
      hoverGroup = new THREE.Group();
      const ghostSphere = new THREE.Mesh(
        new THREE.SphereGeometry(0.285, 22, 14),
        new THREE.MeshBasicMaterial({
          color: 0xC4B5FD,
          transparent: true,
          opacity: 0.38,
          depthWrite: false
        })
      );
      ghostSphere.scale.set(1, 0.45, 1);
      hoverStoneMesh = ghostSphere;

      hoverReticleMesh = new THREE.Mesh(
        new THREE.RingGeometry(0.32, 0.38, 32),
        new THREE.MeshBasicMaterial({
          color: 0xF3D08B,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.78,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      hoverReticleMesh.rotation.x = -Math.PI / 2;
      hoverReticleMesh.position.y = -0.11;
      hoverGroup.add(ghostSphere, hoverReticleMesh);
      hoverGroup.visible = false;
      boardGroup.add(hoverGroup);

      // 星象推演提示灯柱
      hintGroup = new THREE.Group();
      const hintGem = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.20, 0),
        new THREE.MeshStandardMaterial({
          color: 0xFDE68A,
          emissive: 0xD97706,
          emissiveIntensity: 0.85,
          metalness: 0.6,
          roughness: 0.18
        })
      );
      hintGem.position.y = 0.56;
      const hintRing = new THREE.Mesh(
        new THREE.RingGeometry(0.28, 0.42, 36),
        new THREE.MeshBasicMaterial({
          color: 0xF5D07B,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.86,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      hintRing.rotation.x = -Math.PI / 2;
      hintRing.position.y = 0.028;
      hintGroup.add(hintGem, hintRing);
      hintGroup.visible = false;
      boardGroup.add(hintGroup);

      ensureSharedStoneAssets();
      initContactShadowBatch();
      bindQualitySyncListeners();
      probeAndMountExternalAssets();
      bindStagePointerEvents(renderer.domElement);
      window.addEventListener('resize', onResize);
      startRenderLoop();
    }

    // =========================================================================
    // 7. 完整保留 0.6 倍速角色彩色流星系统（无白色方块星尘点，15~35s 随机）
    // =========================================================================
    function getRosterMeteorPalette() {
      const roster = (window.GLOBAL_CHIBI_ROSTER && window.GLOBAL_CHIBI_ROSTER.length)
        ? window.GLOBAL_CHIBI_ROSTER
        : [
            { name: 'Aurelius', color: '#FACC15' },
            { name: 'Crimson', color: '#EF4444' },
            { name: 'Echo', color: '#2563EB' },
            { name: 'Ice', color: '#F8FAFC' },
            { name: 'Night', color: '#111827' },
            { name: 'River', color: '#9333EA' }
          ];
      return roster.map(ch => {
        const hex = String(ch.color || '#F8FAFC').trim();
        const m = /^#?([0-9a-f]{6})$/i.exec(hex);
        const n = m ? parseInt(m[1], 16) : 0xF8FAFC;
        const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        const isDark = luma < 52;
        return {
          name: ch.name || 'Star',
          hex: '#' + n.toString(16).padStart(6, '0'),
          r, g, b,
          isDark,
          glowRgb: isDark ? '148, 163, 184' : `${r}, ${g}, ${b}`,
          coreHex: isDark ? '#0B0F1A' : '#FFFFFF',
          rimHex: isDark ? '#CBD5E1' : ('#' + n.toString(16).padStart(6, '0'))
        };
      });
    }

    function initMeteorCanvas() {
      meteorCanvas = document.getElementById('gomoku-meteor-canvas');
      if (!meteorCanvas) return;
      meteorCtx = meteorCanvas.getContext('2d');
      resizeMeteorCanvas();
    }

    function resizeMeteorCanvas() {
      if (!meteorCanvas) return;
      const dpr = activePixelRatio || 1.0;
      const w = window.innerWidth || 1280;
      const h = window.innerHeight || 720;
      meteorCanvas.width = Math.max(1, Math.floor(w * dpr));
      meteorCanvas.height = Math.max(1, Math.floor(h * dpr));
      if (meteorCtx) meteorCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function resetMeteorScheduler(nowMs = performance.now()) {
      meteorList = [];
      meteorNextAtMs = nowMs + (15 + Math.random() * 20) * 1000;
      if (meteorCtx && meteorCanvas) {
        meteorCtx.clearRect(0, 0, window.innerWidth || 1280, window.innerHeight || 720);
      }
      meteorWasDirty = false;
    }

    function spawnMeteor(count = null, forcedColorIdx = null) {
      if (!meteorCanvas) initMeteorCanvas();
      const palette = getRosterMeteorPalette();
      if (!palette.length) return [];
      const num = (typeof count === 'number' && count > 0) ? Math.min(6, Math.floor(count)) : (Math.random() < 0.30 ? 2 : 1);
      const w = window.innerWidth || 1280;
      const h = window.innerHeight || 720;
      const created = [];
      const usedIdx = new Set();

      for (let i = 0; i < num; i++) {
        let cIdx = (typeof forcedColorIdx === 'number' && i === 0)
          ? ((forcedColorIdx % palette.length) + palette.length) % palette.length
          : Math.floor(Math.random() * palette.length);
        if (num > 1 && usedIdx.has(cIdx)) {
          cIdx = (cIdx + 1 + Math.floor(Math.random() * Math.max(1, palette.length - 1))) % palette.length;
        }
        usedIdx.add(cIdx);
        const col = palette[cIdx];

        const dirRightToLeft = Math.random() < 0.62;
        const startX = dirRightToLeft
          ? w * (0.34 + Math.random() * 0.64)
          : w * (0.02 + Math.random() * 0.60);
        const startY = h * (0.03 + Math.random() * 0.28);
        const angleDeg = dirRightToLeft
          ? (136 + Math.random() * 22)
          : (22 + Math.random() * 22);
        const rad = angleDeg * Math.PI / 180;
        const speed = (560 + Math.random() * 320) * 0.6;
        const maxLife = (0.85 + Math.random() * 0.55) / 0.6;
        const tailLen = 175 + Math.random() * 145;
        const delaySec = i * (0.28 + Math.random() * 0.36);

        meteorList.push({
          x: startX,
          y: startY,
          vx: Math.cos(rad) * speed,
          vy: Math.sin(rad) * speed,
          tailLen,
          width: 2.3 + Math.random() * 1.4,
          age: -delaySec,
          maxLife,
          col,
          sparks: []
        });
        created.push({ name: col.name, hex: col.hex });
      }
      return created;
    }

    function updateAndDrawMeteors(now, dt) {
      if (!meteorCanvas) initMeteorCanvas();
      if (!meteorCtx) return;
      const w = window.innerWidth || 1280;
      const h = window.innerHeight || 720;

      if (meteorNextAtMs > 0 && now >= meteorNextAtMs) {
        spawnMeteor();
        meteorNextAtMs = now + (15 + Math.random() * 20) * 1000;
      }

      if (meteorList.length === 0) {
        if (meteorWasDirty) {
          meteorCtx.clearRect(0, 0, w, h);
          meteorWasDirty = false;
        }
        return;
      }

      meteorCtx.clearRect(0, 0, w, h);
      meteorWasDirty = true;

      for (let i = meteorList.length - 1; i >= 0; i--) {
        const m = meteorList[i];
        m.age += dt;
        if (m.age < 0) continue;
        if (m.age >= m.maxLife) {
          meteorList.splice(i, 1);
          continue;
        }

        m.x += m.vx * dt;
        m.y += m.vy * dt;

        const p = m.age / m.maxLife;
        const fadeIn = Math.min(1, p / 0.14);
        const fadeOut = Math.max(0, 1 - Math.pow(Math.max(0, (p - 0.55) / 0.45), 1.6));
        const alpha = fadeIn * fadeOut;

        const spd = Math.hypot(m.vx, m.vy) || 1;
        const dx = m.vx / spd, dy = m.vy / spd;
        const curTail = m.tailLen * (0.45 + 0.55 * Math.sin(Math.min(1, p * 1.35) * Math.PI * 0.5));
        const tx = m.x - dx * curTail;
        const ty = m.y - dy * curTail;

        if (Math.random() < 0.42 && m.sparks.length < 18) {
          m.sparks.push({
            x: m.x - dx * (8 + Math.random() * 26) + (Math.random() - 0.5) * 6,
            y: m.y - dy * (8 + Math.random() * 26) + (Math.random() - 0.5) * 6,
            vx: (-dx * (18 + Math.random() * 42) + (Math.random() - 0.5) * 28) * 0.6,
            vy: (-dy * (18 + Math.random() * 42) + (Math.random() - 0.5) * 28) * 0.6,
            life: 0,
            maxLife: 0.40 + Math.random() * 0.42,
            sz: 0.9 + Math.random() * 1.4
          });
        }

        const ctx = meteorCtx;
        ctx.save();

        if (m.col.isDark) {
          const rimGrad = ctx.createLinearGradient(m.x, m.y, tx, ty);
          rimGrad.addColorStop(0, `rgba(226, 232, 240, ${0.88 * alpha})`);
          rimGrad.addColorStop(0.28, `rgba(148, 163, 184, ${0.46 * alpha})`);
          rimGrad.addColorStop(1, 'rgba(148, 163, 184, 0)');
          ctx.strokeStyle = rimGrad;
          ctx.lineWidth = m.width * 2.5;
          ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(tx, ty); ctx.stroke();

          const darkGrad = ctx.createLinearGradient(m.x, m.y, tx, ty);
          darkGrad.addColorStop(0, `rgba(11, 15, 26, ${0.95 * alpha})`);
          darkGrad.addColorStop(0.65, `rgba(17, 24, 39, ${0.78 * alpha})`);
          darkGrad.addColorStop(1, 'rgba(17, 24, 39, 0)');
          ctx.strokeStyle = darkGrad;
          ctx.lineWidth = m.width * 1.25;
          ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(tx, ty); ctx.stroke();

          const hRad = ctx.createRadialGradient(m.x, m.y, 1.5, m.x, m.y, 13);
          hRad.addColorStop(0, `rgba(15, 23, 42, ${0.95 * alpha})`);
          hRad.addColorStop(0.45, `rgba(226, 232, 240, ${0.85 * alpha})`);
          hRad.addColorStop(1, 'rgba(148, 163, 184, 0)');
          ctx.fillStyle = hRad;
          ctx.beginPath(); ctx.arc(m.x, m.y, 13, 0, Math.PI * 2); ctx.fill();
        } else {
          ctx.globalCompositeOperation = 'lighter';

          const outerGrad = ctx.createLinearGradient(m.x, m.y, tx, ty);
          outerGrad.addColorStop(0, `rgba(${m.col.glowRgb}, ${0.72 * alpha})`);
          outerGrad.addColorStop(0.35, `rgba(${m.col.glowRgb}, ${0.30 * alpha})`);
          outerGrad.addColorStop(1, `rgba(${m.col.glowRgb}, 0)`);
          ctx.strokeStyle = outerGrad;
          ctx.lineWidth = m.width * 3.4;
          ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(tx, ty); ctx.stroke();

          const midGrad = ctx.createLinearGradient(m.x, m.y, tx, ty);
          midGrad.addColorStop(0, `rgba(255, 255, 255, ${0.96 * alpha})`);
          midGrad.addColorStop(0.18, `rgba(${m.col.glowRgb}, ${0.92 * alpha})`);
          midGrad.addColorStop(0.70, `rgba(${m.col.glowRgb}, ${0.32 * alpha})`);
          midGrad.addColorStop(1, `rgba(${m.col.glowRgb}, 0)`);
          ctx.strokeStyle = midGrad;
          ctx.lineWidth = m.width;
          ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(tx, ty); ctx.stroke();

          const headGlow = ctx.createRadialGradient(m.x, m.y, 0.5, m.x, m.y, 15);
          headGlow.addColorStop(0, `rgba(255, 255, 255, ${0.98 * alpha})`);
          headGlow.addColorStop(0.32, `rgba(${m.col.glowRgb}, ${0.75 * alpha})`);
          headGlow.addColorStop(1, `rgba(${m.col.glowRgb}, 0)`);
          ctx.fillStyle = headGlow;
          ctx.beginPath(); ctx.arc(m.x, m.y, 15, 0, Math.PI * 2); ctx.fill();

          ctx.strokeStyle = `rgba(255, 255, 255, ${0.82 * alpha})`;
          ctx.lineWidth = 1.1;
          const fl = 9.5;
          ctx.beginPath();
          ctx.moveTo(m.x - fl, m.y); ctx.lineTo(m.x + fl, m.y);
          ctx.moveTo(m.x, m.y - fl); ctx.lineTo(m.x, m.y + fl);
          ctx.stroke();
        }

        for (let s = m.sparks.length - 1; s >= 0; s--) {
          const sp = m.sparks[s];
          sp.life += dt;
          if (sp.life >= sp.maxLife) { m.sparks.splice(s, 1); continue; }
          sp.x += sp.vx * dt;
          sp.y += sp.vy * dt;
          const sa = (1 - sp.life / sp.maxLife) * alpha * 0.85;
          ctx.fillStyle = `rgba(${m.col.glowRgb}, ${sa})`;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, sp.sz, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();
      }
    }

    // =========================================================================
    // 8. 交互：左键纯落子，右键/中键拖拽旋转，滚轮柔和缩放，十字星轨瞄准线
    // =========================================================================
    function onResize() {
      const el = document.getElementById('gomoku-3d-stage');
      syncQualitySettings(true);
      if (!el || !renderer || !camera) return;
      const w = el.clientWidth || window.innerWidth;
      const h = el.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    }

    function screenToBoardCell(clientX, clientY) {
      if (!renderer || !camera || !raycaster) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(ndc, camera);
      if (!raycaster.ray.intersectPlane(hitPlane, hitPt)) return null;
      return worldToGrid(hitPt.x, hitPt.z);
    }

    function updateHoverAim(clientX, clientY) {
      const canInteract = !gameOver && !matchPaused && !aiThinking && !undoWindowActive && !undoConsentPending && !mpUndoAwaitingRemote && currentTurn === cfg.humanColor && !(isMultiplayer && mpOfflineAIColors.has(cfg.humanColor));
      const stageEl = document.getElementById('gomoku-3d-stage');
      if (!canInteract || isOrbitDragging) {
        if (hoverGroup) hoverGroup.visible = false;
        if (crosshairGroup) crosshairGroup.visible = false;
        if (stageEl) stageEl.style.cursor = isOrbitDragging ? 'grabbing' : 'default';
        return;
      }

      const cell = screenToBoardCell(clientX, clientY);
      if (cell && grid[cell.r][cell.c] === 0) {
        const w = gridToWorld(cell.r, cell.c);
        const accentHex = cfg.humanColor === 1 ? 0xC084FC : 0xF3D08B;

        if (hoverGroup) {
          hoverGroup.position.set(w.x, 0.14, w.z);
          if (hoverStoneMesh) hoverStoneMesh.material.color.setHex(accentHex);
          if (hoverReticleMesh) hoverReticleMesh.material.color.setHex(accentHex);
          hoverGroup.visible = true;
        }
        if (crosshairGroup) {
          crossLineH.position.set(0, 0.014, w.z);
          crossLineV.position.set(w.x, 0.015, 0);
          crossLineH.material.color.setHex(accentHex);
          crossLineV.material.color.setHex(accentHex);
          crossTickH.position.set(w.x, 0.018, w.z);
          crossTickV.position.set(w.x, 0.019, w.z);
          crosshairGroup.visible = true;
        }
        if (stageEl) stageEl.style.cursor = 'pointer';
      } else {
        if (hoverGroup) hoverGroup.visible = false;
        if (crosshairGroup) crosshairGroup.visible = false;
        if (stageEl) stageEl.style.cursor = 'crosshair';
      }
    }

    function attemptHumanPlaceAt(clientX, clientY) {
      if (gameOver || matchPaused || aiThinking || undoWindowActive || undoConsentPending || mpUndoAwaitingRemote || currentTurn !== cfg.humanColor) return;
      if (isMultiplayer && mpOfflineAIColors.has(cfg.humanColor)) return;
      const cell = screenToBoardCell(clientX, clientY);
      if (cell && grid[cell.r][cell.c] === 0) {
        if (hoverGroup) hoverGroup.visible = false;
        if (crosshairGroup) crosshairGroup.visible = false;
        if (placeStone(cell.r, cell.c, cfg.humanColor, false) && isMultiplayer && window.MultiplayerApp) {
          MultiplayerApp.sendGameCmd('gomoku', 'place', { r: cell.r, c: cell.c, color: cfg.humanColor });
        }
      }
    }

    function bindStagePointerEvents(domEl) {
      const stageEl = document.getElementById('gomoku-3d-stage');

      // 禁用棋盘画布右键系统菜单，确保右键拖拽丝滑旋转
      domEl.addEventListener('contextmenu', (e) => {
        e.preventDefault();
      });

      domEl.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch') {
          touchDragActive = true;
          touchMoved = 0;
          lastPtrX = e.clientX;
          lastPtrY = e.clientY;
          leftDownX = e.clientX;
          leftDownY = e.clientY;
          return;
        }

        if (e.button === 0) {
          // 左键纯落子：绝不触发旋转
          leftDownActive = true;
          leftDownX = e.clientX;
          leftDownY = e.clientY;
        } else if (e.button === 2 || e.button === 1) {
          // 右键 / 中键拖拽旋转 3D 视角
          e.preventDefault();
          isOrbitDragging = true;
          orbitButton = e.button;
          lastPtrX = e.clientX;
          lastPtrY = e.clientY;
          if (stageEl) stageEl.classList.add('is-orbiting');
          if (hoverGroup) hoverGroup.visible = false;
          if (crosshairGroup) crosshairGroup.visible = false;
        }
      });

      window.addEventListener('pointermove', (e) => {
        const gView = document.getElementById('view-game-gomoku');
        if (!gView || gView.classList.contains('hidden')) return;

        if (touchDragActive && e.pointerType === 'touch') {
          const dx = e.clientX - lastPtrX;
          const dy = e.clientY - lastPtrY;
          touchMoved += Math.hypot(dx, dy);
          lastPtrX = e.clientX;
          lastPtrY = e.clientY;
          if (touchMoved > 8 && !isTopView) {
            targetYaw -= dx * 0.0065;
            targetPitch = Math.max(0.42, Math.min(1.48, targetPitch + dy * 0.0055));
          }
          return;
        }

        if (isOrbitDragging) {
          const dx = e.clientX - lastPtrX;
          const dy = e.clientY - lastPtrY;
          lastPtrX = e.clientX;
          lastPtrY = e.clientY;
          if (!isTopView) {
            targetYaw -= dx * 0.0068;
            targetPitch = Math.max(0.40, Math.min(1.48, targetPitch + dy * 0.0055));
          }
          return;
        }

        updateHoverAim(e.clientX, e.clientY);
      });

      window.addEventListener('pointerup', (e) => {
        const gView = document.getElementById('view-game-gomoku');
        const visible = gView && !gView.classList.contains('hidden');

        if (touchDragActive && e.pointerType === 'touch') {
          touchDragActive = false;
          if (visible && touchMoved < 10) {
            attemptHumanPlaceAt(e.clientX, e.clientY);
          }
          return;
        }

        if (isOrbitDragging && (e.button === orbitButton || e.button === 2 || e.button === 1)) {
          isOrbitDragging = false;
          orbitButton = -1;
          if (stageEl) stageEl.classList.remove('is-orbiting');
          if (visible) updateHoverAim(e.clientX, e.clientY);
          return;
        }

        if (leftDownActive && e.button === 0) {
          leftDownActive = false;
          if (visible && Math.hypot(e.clientX - leftDownX, e.clientY - leftDownY) < 18) {
            attemptHumanPlaceAt(e.clientX, e.clientY);
          }
        }
      });

      domEl.addEventListener('pointerleave', () => {
        if (hoverGroup) hoverGroup.visible = false;
        if (crosshairGroup) crosshairGroup.visible = false;
      });

      domEl.addEventListener('wheel', (e) => {
        e.preventDefault();
        targetDist = Math.max(10.0, Math.min(28.0, targetDist + e.deltaY * 0.01));
      }, { passive: false });
    }

    // =========================================================================
    // 9. 实时帧循环（含 FPS 汇报、隐藏节能、放射星尘、流光脉冲与星仪旋转）
    // =========================================================================
    function reportFrameFps(now) {
      let handled = false;
      if (typeof window.__zllReportFrame === 'function') {
        try { window.__zllReportFrame(now); handled = true; } catch (_) {}
      }
      if (typeof window.registerGameFpsFrame === 'function') {
        try { window.registerGameFpsFrame(now); handled = true; } catch (_) {}
      }
      if (handled) return;

      // 兜底直接驱动全局 FPS 胶囊，确保无论是否外接钩子都实时显示真实帧率
      fpsFrames++;
      if (now - fpsLastSample >= 500) {
        const elapsed = now - fpsLastSample;
        const fps = Math.round((fpsFrames * 1000) / Math.max(1, elapsed));
        const ms = (elapsed / Math.max(1, fpsFrames)).toFixed(1);
        const valEl = document.getElementById('zll-fps-val');
        const msEl = document.getElementById('zll-fps-ms');
        const dotEl = document.getElementById('zll-fps-dot');
        if (valEl) valEl.textContent = fps + ' FPS';
        if (msEl) msEl.textContent = '(' + ms + 'ms)';
        if (dotEl) dotEl.style.background = fps >= 45 ? '#22C55E' : (fps >= 28 ? '#F59E0B' : '#EF4444');
        window.__zllLastFps = fps;
        fpsFrames = 0;
        fpsLastSample = now;
      }
    }

    function stopRenderLoop() {
      if (renderRafId !== null) {
        cancelAnimationFrame(renderRafId);
        renderRafId = null;
      }
      loopStarted = false;
    }

    function bindRenderLoopLifecycleObservers() {
      if (renderLoopObserversBound) return;
      renderLoopObserversBound = true;
      const syncLoopVisibility = () => {
        const gView = document.getElementById('view-game-gomoku');
        if (!gView || gView.classList.contains('hidden') || document.hidden) {
          stopRenderLoop();
        } else if (renderer && scene && camera) {
          startRenderLoop();
        }
      };
      document.addEventListener('visibilitychange', syncLoopVisibility);
      const gView = document.getElementById('view-game-gomoku');
      if (gView && typeof MutationObserver === 'function') {
        const obs = new MutationObserver(syncLoopVisibility);
        obs.observe(gView, { attributes: true, attributeFilter: ['class'] });
      }
    }

    function startRenderLoop() {
      bindRenderLoopLifecycleObservers();
      if (loopStarted) return;
      const gViewInit = document.getElementById('view-game-gomoku');
      if (!gViewInit || gViewInit.classList.contains('hidden') || document.hidden || !renderer || !scene || !camera) {
        return;
      }
      loopStarted = true;
      lastTick = performance.now();
      fpsFrames = 0;
      fpsLastSample = performance.now();

      function frame(now) {
        renderRafId = null;
        const gView = document.getElementById('view-game-gomoku');
        if (!gView || gView.classList.contains('hidden') || document.hidden || !renderer || !scene || !camera) {
          loopStarted = false;
          lastTick = now;
          fpsFrames = 0;
          fpsLastSample = now;
          return;
        }
        renderRafId = requestAnimationFrame(frame);

        const dt = Math.min(0.05, Math.max(0.001, (now - lastTick) / 1000));
        lastTick = now;
        reportFrameFps(now);

        if (now - lastQualityPollMs >= 400) {
          lastQualityPollMs = now;
          syncQualitySettings(false);
        }

        // 平滑相机跟踪（支持五连微推近焦点）
        camYaw += (targetYaw - camYaw) * 0.11;
        camPitch += (targetPitch - camPitch) * 0.11;
        camDist += (targetDist - camDist) * 0.10;
        camLookX += (targetLookX - camLookX) * 0.08;
        camLookY += (targetLookY - camLookY) * 0.08;
        camLookZ += (targetLookZ - camLookZ) * 0.08;

        camera.position.set(
          camLookX + Math.sin(camYaw) * Math.cos(camPitch) * camDist,
          camLookY + Math.sin(camPitch) * camDist,
          camLookZ + Math.cos(camYaw) * Math.cos(camPitch) * camDist
        );
        camera.lookAt(camLookX, camLookY, camLookZ);

        // 3D 镂空星仪双环反向优雅旋转 & 日月自转微律动
        if (yellowRingGroup) yellowRingGroup.rotation.y -= dt * 0.11;
        if (purpleRingGroup) purpleRingGroup.rotation.y += dt * 0.14;
        if (sunCoreSpinGroup) {
          sunCoreSpinGroup.rotation.y += dt * 0.65;
          if (sunCoreSpinGroup.userData && sunCoreSpinGroup.userData.spinTarget) {
            sunCoreSpinGroup.userData.spinTarget.rotation.y -= dt * 1.1;
          }
        }
        if (moonSculptGroup) {
          moonSculptGroup.rotation.y -= dt * 0.45;
          moonSculptGroup.position.y = Math.sin(now * 0.0022) * 0.06;
        }
        if (nebulaHaloMesh) {
          nebulaHaloMesh.rotation.z += dt * 0.03;
        }

        updateAndDrawMeteors(now, dt);

        // 新落子弹跳入位动画（落地后立即冻结静态矩阵并合批至 InstancedMesh）
        for (let i = 0; i < moveHistory.length; i++) {
          const m = moveHistory[i];
          if (m.dropDone) continue;
          const p = Math.min(1, (now - m.dropStartMs) / 230);
          if (p >= 1) {
            m.mesh.position.y = m.winElevated ? 0.21 : 0.14;
            if (m.winElevated) m.mesh.scale.setScalar(1.12);
            m.dropDone = true;
            finalizeSettledStone(m);
          } else {
            const bounce = p < 0.72
              ? 1 - Math.pow(1 - p / 0.72, 2)
              : 1 - Math.sin(((p - 0.72) / 0.28) * Math.PI) * 0.14;
            const curY = 1.28 * (1 - bounce) + 0.14;
            m.mesh.position.y = curY;
            const shNode = m.mesh.userData && m.mesh.userData.contactShadowNode;
            if (shNode) {
              shNode.position.y = 0.003 - curY;
              const hNorm = Math.min(1, Math.max(0, (curY - 0.14) / 1.18));
              shNode.scale.setScalar(0.72 + 0.28 * (1 - hNorm));
            }
          }
        }

        // 扩散波纹
        for (let i = shockwaves.length - 1; i >= 0; i--) {
          const sw = shockwaves[i];
          sw.life += dt;
          const prog = Math.min(1, sw.life / sw.maxLife);
          const s = 1 + prog * (sw.maxScale || 2.4);
          sw.mesh.scale.set(s, s, 1);
          sw.mat.opacity = (1 - prog) * (sw.initOpacity || 0.82);
          if (sw.life >= sw.maxLife) {
            if (fxGroup) fxGroup.remove(sw.mesh);
            safeDispose(sw.mesh);
            shockwaves.splice(i, 1);
          }
        }

        // 落子 12 颗放射星尘 & 五连星尘粒子更新
        for (let i = radialSparks.length - 1; i >= 0; i--) {
          const sp = radialSparks[i];
          sp.life += dt;
          if (sp.life >= sp.maxLife) {
            if (fxGroup) fxGroup.remove(sp.mesh);
            safeDispose(sp.mesh);
            radialSparks.splice(i, 1);
            continue;
          }
          const p = sp.life / sp.maxLife;
          sp.mesh.position.x += sp.vx * dt;
          sp.mesh.position.y += sp.vy * dt;
          sp.mesh.position.z += sp.vz * dt;
          sp.vy -= sp.gravity * dt;
          sp.vx *= 0.96;
          sp.vz *= 0.96;
          const sc = Math.max(0.05, (1 - p) * sp.baseScale);
          sp.mesh.scale.setScalar(sc);
          sp.mat.opacity = (1 - p) * 0.95;
        }

        // 五连升腾星柱动画
        for (let i = winColumns.length - 1; i >= 0; i--) {
          const col = winColumns[i];
          col.life += dt;
          const p = Math.min(1, col.life / col.maxLife);
          const hScale = 0.2 + Math.sin(Math.min(1, p * 1.4) * Math.PI * 0.5) * 1.25;
          col.mesh.scale.set(1 - p * 0.25, hScale, 1 - p * 0.25);
          col.mat.opacity = (1 - p) * 0.62;
          if (col.life >= col.maxLife) {
            if (fxGroup) fxGroup.remove(col.mesh);
            safeDispose(col.mesh);
            winColumns.splice(i, 1);
          }
        }

        // 共鸣束外晕微呼吸脉冲
        if (resonanceOuterMeshes.length > 0) {
          const glowWave = 0.36 + Math.sin(now * 0.0055) * 0.14;
          for (let i = 0; i < resonanceOuterMeshes.length; i++) {
            const rm = resonanceOuterMeshes[i];
            if (rm && rm.material) rm.material.opacity = glowWave * (rm.userData.opFactor || 1);
          }
        }

        if (lastMoveRing && lastMoveRing.visible) {
          const pulse = 1 + Math.sin(now * 0.0065) * 0.10;
          lastMoveRing.scale.set(pulse, pulse, 1);
        }

        if (hintGroup && hintGroup.visible) {
          hintGroup.children[0].rotation.y += dt * 2.4;
          hintGroup.children[0].position.y = 0.56 + Math.sin(now * 0.006) * 0.10;
          const hp = 1 + Math.sin(now * 0.0075) * 0.14;
          hintGroup.children[1].scale.set(hp, hp, 1);
        }

        if (typeof updateFireworkBursts === 'function') {
          updateFireworkBursts(scene, bursts, dt);
        }
        renderer.render(scene, camera);
      }
      renderRafId = requestAnimationFrame(frame);
    }

    // =========================================================================
    // 10. 落子星尘、双层流光共鸣束 & 震撼五连绝杀（1→5 逐子引爆 + 1.65s 延迟弹窗）
    // =========================================================================
    function spawnStoneShockwave(wx, wz, color, big = false) {
      if (!fxGroup) return;
      const accent = color === 1 ? 0xC084FC : 0xF3D08B;
      const geo = new THREE.RingGeometry(big ? 0.22 : 0.16, big ? 0.36 : 0.24, 32);
      const mat = new THREE.MeshBasicMaterial({
        color: accent,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: big ? 0.95 : 0.82,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(wx, 0.032, wz);
      fxGroup.add(mesh);
      shockwaves.push({
        mesh, mat, life: 0,
        maxLife: big ? 0.65 : 0.44,
        maxScale: big ? 3.2 : 2.3,
        initOpacity: big ? 0.95 : 0.82
      });
    }

    // 落子 12 颗放射星尘（共享几何体，避免每次落子反复上传缓冲）
    function spawnRadialStardust(wx, wz, color, count = 12, boost = 1.0) {
      if (!fxGroup) return;
      ensureSharedStoneAssets();
      const mainHex = color === 1 ? 0xC4B5FD : 0xFCE3A6;
      const subHex = color === 1 ? 0x9333EA : 0xE5A93C;
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.28;
        const spd = (1.15 + Math.random() * 1.15) * boost;
        const mat = new THREE.MeshBasicMaterial({
          color: i % 2 === 0 ? mainHex : subHex,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        });
        const mesh = new THREE.Mesh(sharedStoneAssets.sparkGeo, mat);
        mesh.position.set(wx, 0.16, wz);
        fxGroup.add(mesh);
        radialSparks.push({
          mesh,
          mat,
          vx: Math.cos(ang) * spd,
          vy: (0.85 + Math.random() * 1.1) * boost,
          vz: Math.sin(ang) * spd,
          gravity: 3.1,
          life: 0,
          maxLife: 0.42 + Math.random() * 0.26,
          baseScale: (0.9 + Math.random() * 0.5) * boost
        });
      }
    }

    function clearResonanceAndWinFX() {
      resonanceOuterMeshes = [];
      if (resonanceGroup) {
        while (resonanceGroup.children.length > 0) {
          const ch = resonanceGroup.children.pop();
          safeDispose(ch);
        }
      }
    }

    // 双层流光共鸣束：亮白细芯 + AdditiveBlending 彩色外晕
    function addDualLayerBeam(r1, c1, r2, c2, haloColorHex, coreRadius = 0.022, haloRadius = 0.078, yPos = 0.12, opFactor = 1.0) {
      if (!resonanceGroup) return;
      const p1 = gridToWorld(r1, c1);
      const p2 = gridToWorld(r2, c2);
      const v1 = new THREE.Vector3(p1.x, yPos, p1.z);
      const v2 = new THREE.Vector3(p2.x, yPos, p2.z);
      const dist = v1.distanceTo(v2);
      if (dist < 0.001) return;
      const mid = v1.clone().add(v2).multiplyScalar(0.5);
      const quat = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        v2.clone().sub(v1).normalize()
      );

      // 内芯：高亮度白芯
      const coreMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(coreRadius, coreRadius, dist, 10),
        new THREE.MeshBasicMaterial({
          color: 0xFFFFFF,
          transparent: true,
          opacity: 0.94,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      coreMesh.position.copy(mid);
      coreMesh.quaternion.copy(quat);
      resonanceGroup.add(coreMesh);

      // 外晕：AdditiveBlending 流光外层
      const haloMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(haloRadius, haloRadius, dist + 0.08, 12),
        new THREE.MeshBasicMaterial({
          color: haloColorHex,
          transparent: true,
          opacity: 0.42 * opFactor,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      haloMesh.position.copy(mid);
      haloMesh.quaternion.copy(quat);
      haloMesh.userData.opFactor = opFactor;
      resonanceGroup.add(haloMesh);
      resonanceOuterMeshes.push(haloMesh);
    }

    function scanResonanceSegments() {
      clearResonanceAndWinFX();
      const counts = { 1: 0, 2: 0 };
      for (let r = 0; r < GRID_N; r++) {
        for (let c = 0; c < GRID_N; c++) {
          const color = grid[r][c];
          if (color === 0) continue;
          for (const [dr, dc] of DIRS) {
            const pr = r - dr, pc = c - dc;
            if (pr >= 0 && pr < GRID_N && pc >= 0 && pc < GRID_N && grid[pr][pc] === color) continue;
            let len = 1;
            let nr = r + dr, nc = c + dc;
            while (nr >= 0 && nr < GRID_N && nc >= 0 && nc < GRID_N && grid[nr][nc] === color) {
              len++;
              nr += dr;
              nc += dc;
            }
            if (len >= 3) {
              counts[color]++;
              if (cfg.ruleStyle === 'astral') {
                const er = r + (len - 1) * dr;
                const ec = c + (len - 1) * dc;
                const haloCol = color === 1 ? 0xA855F7 : 0xF5B942;
                addDualLayerBeam(
                  r, c, er, ec, haloCol,
                  len >= 4 ? 0.030 : 0.021,
                  len >= 4 ? 0.098 : 0.072,
                  0.10,
                  len >= 4 ? 1.25 : 0.95
                );
              }
            }
          }
        }
      }
      const elB = document.getElementById('res-gomoku-black');
      const elW = document.getElementById('res-gomoku-white');
      if (elB) elB.innerText = counts[1];
      if (elW) elW.innerText = counts[2];
      return counts;
    }

    function checkWinAt(r, c, color) {
      for (const [dr, dc] of DIRS) {
        const line = [[r, c]];
        for (let s = 1; s < 5; s++) {
          const nr = r + dr * s, nc = c + dc * s;
          if (nr >= 0 && nr < GRID_N && nc >= 0 && nc < GRID_N && grid[nr][nc] === color) line.push([nr, nc]);
          else break;
        }
        for (let s = 1; s < 5; s++) {
          const nr = r - dr * s, nc = c - dc * s;
          if (nr >= 0 && nr < GRID_N && nc >= 0 && nc < GRID_N && grid[nr][nc] === color) line.unshift([nr, nc]);
          else break;
        }
        if (line.length >= 5) return line;
      }
      return null;
    }

    function spawnWinLightColumn(wx, wz, colorHex) {
      if (!fxGroup) return;
      const geo = new THREE.CylinderGeometry(0.18, 0.34, 2.8, 18, 1, true);
      geo.translate(0, 1.4, 0);
      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.62,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(wx, 0.04, wz);
      fxGroup.add(mesh);
      winColumns.push({ mesh, mat, life: 0, maxLife: 1.35 });
    }

    function triggerWinCelebration(winLine, winnerColor) {
      const fireGen = matchGen;
      const mid = winLine[Math.floor(winLine.length / 2)];
      const midW = gridToWorld(mid[0], mid[1]);

      // 镜头平滑微推近五连核心区域
      if (!isTopView) {
        targetLookX = midW.x * 0.42;
        targetLookZ = midW.z * 0.42;
        targetLookY = 0.2;
        targetDist = Math.max(12.8, Math.min(targetDist, 14.4));
        targetPitch = Math.max(0.68, Math.min(targetPitch, 0.82));
      }

      const hexMain = winnerColor === 1 ? 0xC084FC : 0xF5C663;
      const hexSub = winnerColor === 1 ? 0xE9D5FF : 0xFEF08A;

      // 1 → 5 逐子点亮引爆（每子间隔 165ms）
      winLine.forEach(([wr, wc], idx) => {
        setTimeout(() => {
          if (fireGen !== matchGen || !scene) return;
          const w = gridToWorld(wr, wc);

          // 逐子点亮立体金白光环 + 升腾星柱
          if (resonanceGroup) {
            const halo = new THREE.Mesh(
              new THREE.RingGeometry(0.36, 0.50, 36),
              new THREE.MeshBasicMaterial({
                color: 0xFDE68A,
                side: THREE.DoubleSide,
                transparent: true,
                opacity: 0.96,
                blending: THREE.AdditiveBlending,
                depthWrite: false
              })
            );
            halo.rotation.x = -Math.PI / 2;
            halo.position.set(w.x, 0.042, w.z);
            resonanceGroup.add(halo);
          }

          // 胜利棋子微浮放大高光（兼容静止矩阵冻结与 InstancedMesh 合批更新）
          const stGrp = stoneMeshes.get(`${wr},${wc}`);
          const mvEntry = moveHistory.find(m => m.r === wr && m.c === wc);
          if (mvEntry) mvEntry.winElevated = true;
          if (stGrp) {
            stGrp.scale.setScalar(1.12);
            stGrp.position.y = 0.21;
            const shNode = stGrp.userData && stGrp.userData.contactShadowNode;
            if (shNode) {
              shNode.position.set(-0.04, (0.003 - 0.21) / 1.12, -0.05);
              shNode.scale.setScalar(0.95);
              shNode.updateMatrix();
            }
            stGrp.updateMatrix();
            stGrp.updateMatrixWorld(true);
            if (mvEntry && mvEntry.dropDone) {
              rebuildStoneInstancedBatch(winnerColor);
              rebuildContactShadowBatch();
            }
          }

          // 逐段贯穿绝杀双层流光束
          if (idx > 0) {
            const prev = winLine[idx - 1];
            addDualLayerBeam(prev[0], prev[1], wr, wc, 0xF5C663, 0.042, 0.135, 0.22, 1.45);
          }

          spawnStoneShockwave(w.x, w.z, winnerColor, true);
          spawnRadialStardust(w.x, w.z, winnerColor, 14, 1.35);
          spawnWinLightColumn(w.x, w.z, hexMain);
          playWinStepChime(idx);

          if ((idx === 0 || idx === 2 || idx === winLine.length - 1) && typeof spawnFireworksInto === 'function') {
            if (idx === 0 && typeof playSound === 'function') playSound('firework');
            spawnFireworksInto(scene, bursts, w.x, w.z, hexMain, hexSub, { starCount: 36, aerialCount: 24, aerialHeight: 2.1 });
          }
        }, idx * 165);
      });

      // 延迟 1.65s 再弹出结算弹窗，让玩家完整欣赏五连绝杀演出
      setTimeout(() => {
        if (fireGen !== matchGen) return;
        if (typeof playSound === 'function') playSound('victory');
        const humanWon = winnerColor === cfg.humanColor;
        const winnerName = winnerColor === 1 ? '虚空星核（黑方）' : '月白玉核（白方）';
        const coordsStr = winLine.map(([r, c]) => coordText(r, c)).join(' → ');
        if (typeof showVictoryModal === 'function') {
          showVictoryModal({
            mode: 'gomoku',
            icon: humanWon ? '✦' : '◈',
            title: humanWon ? `星辰加冕 · ${winnerName} 获胜` : `${cfg.vsAI ? 'AI ' : '对手 '}${winnerName} 达成五连`,
            subtitle: humanWon
              ? '绝妙五星连珠贯穿古老星盘！'
              : (cfg.vsAI ? '观星 AI 抓住杀机率先连珠，再来一局挽回荣光！' : '棋逢对手精彩交锋，再来一局互换先后手再战！'),
            statsHtml: `胜方阵营：<strong>${winnerName}</strong><br>对局总手数：<strong>${moveHistory.length} 手</strong><br>五连星轨：<code>${coordsStr}</code>`
          });
        }
      }, 1650);
    }

    // =========================================================================
    // 11. 落子核心逻辑（单机取消 6 秒强制等待，AI 0.42s 直接应手）
    // =========================================================================
    function placeStone(r, c, color, silent = false) {
      if (gameOver || grid[r][c] !== 0) return false;
      grid[r][c] = color;
      const moveNum = moveHistory.length + 1;
      const grp = createStoneGroup(color, moveNum);
      const w = gridToWorld(r, c);
      grp.position.set(w.x, 1.32, w.z);
      if (stonesGroup) stonesGroup.add(grp);
      stoneMeshes.set(`${r},${c}`, grp);
      moveHistory.push({ r, c, color, mesh: grp, dropStartMs: performance.now(), dropDone: false });

      if (lastMoveRing) {
        lastMoveRing.position.set(w.x, 0.022, w.z);
        lastMoveRing.material.color.setHex(color === 1 ? 0xC084FC : 0xF3D08B);
        lastMoveRing.visible = true;
      }
      if (hintGroup) hintGroup.visible = false;

      // 落子扩散波纹 + 12 颗放射星尘 + 升级清脆玉石叩击音
      spawnStoneShockwave(w.x, w.z, color, false);
      spawnRadialStardust(w.x, w.z, color, 12, 1.0);
      if (!silent) playJadeStoneSound(color);

      const resCounts = scanResonanceSegments();
      if (cfg.ruleStyle === 'astral' && resCounts[color] > lastResCount[color]) {
        if (!silent && typeof playSound === 'function') playSound('resonance');
      }
      lastResCount = resCounts;

      const coord = coordText(r, c);
      const sideLabel = color === 1 ? '黑方' : '白方';
      const isHuman = color === cfg.humanColor;
      const winLine = checkWinAt(r, c, color);

      if (winLine) {
        gameOver = true;
        aiThinking = false;
        triggerWinCelebration(winLine, color);
        updateHudUI(`${sideLabel}落子 ${coord}，五星连珠绝杀加冕！`, color === 1 ? 'purple' : 'gold');
        return true;
      }

      if (moveHistory.length >= GRID_N * GRID_N) {
        gameOver = true;
        aiThinking = false;
        if (typeof playSound === 'function') playSound('victory');
        updateHudUI('225 枚星子落满星盘，双方平分星穹。', 'gold');
        const drawGen = matchGen;
        setTimeout(() => {
          if (drawGen !== matchGen) return;
          if (typeof showVictoryModal === 'function') {
            showVictoryModal({
              mode: 'gomoku',
              icon: '◈',
              title: '星盘棋逢对手 · 平局',
              subtitle: '整座 15×15 占星台已布满星辰，难分高下。',
              statsHtml: `总手数：<strong>225 手满盘</strong><br>黑白共鸣：黑 ${resCounts[1]} / 白 ${resCounts[2]}`
            });
          }
        }, 600);
        return true;
      }

      currentTurn = color === 1 ? 2 : 1;

      const isOfflineActor = isMultiplayer && mpOfflineAIColors.has(color);
      const actorTag = isOfflineActor ? '（AI代管）' : (isHuman ? '（你）' : (cfg.vsAI ? '（AI）' : '（对手）'));
      const accent = color === 1 ? 'purple' : 'gold';
      updateHudUI(`第 ${moveNum} 手 · ${sideLabel}${actorTag} 落子 ${coord}`, accent);

      // 单机人机 0.42s 直接应手；联机模式下若轮到掉线 AI 代管方则由代理主持自动落子并广播
      maybeTriggerPendingAITurn();
      return true;
    }

    // =========================================================================
    // 12. 五子棋智能棋型评估 + 2-Ply 搜索 AI（100% 完整保留）
    // =========================================================================
    function analyzeAxisPattern(testGrid, r, c, dr, dc, color) {
      let count = 1, openEnds = 0;
      let gap1Left = false, gap1Right = false;
      let leftExtra = 0, rightExtra = 0;

      let cr = r + dr, cc = c + dc;
      while (cr >= 0 && cr < GRID_N && cc >= 0 && cc < GRID_N && testGrid[cr][cc] === color) {
        count++; cr += dr; cc += dc;
      }
      if (cr >= 0 && cr < GRID_N && cc >= 0 && cc < GRID_N && testGrid[cr][cc] === 0) {
        openEnds++;
        let tr = cr + dr, tc = cc + dc;
        while (tr >= 0 && tr < GRID_N && tc >= 0 && tc < GRID_N && testGrid[tr][tc] === color) {
          rightExtra++; gap1Right = true; tr += dr; tc += dc;
        }
      }

      cr = r - dr; cc = c - dc;
      while (cr >= 0 && cr < GRID_N && cc >= 0 && cc < GRID_N && testGrid[cr][cc] === color) {
        count++; cr -= dr; cc -= dc;
      }
      if (cr >= 0 && cr < GRID_N && cc >= 0 && cc < GRID_N && testGrid[cr][cc] === 0) {
        openEnds++;
        let tr = cr - dr, tc = cc - dc;
        while (tr >= 0 && tr < GRID_N && tc >= 0 && tc < GRID_N && testGrid[tr][tc] === color) {
          leftExtra++; gap1Left = true; tr -= dr; tc -= dc;
        }
      }

      if (count >= 5) return 1000000;
      if (count === 4) {
        if (openEnds === 2) return 110000;
        if (openEnds === 1) return 18000;
        return 0;
      }
      if ((gap1Right && count + rightExtra >= 4) || (gap1Left && count + leftExtra >= 4)) {
        return 16500;
      }
      if (count === 3) {
        if (openEnds === 2) return 12500;
        if (openEnds === 1) return 1200;
        return 0;
      }
      if ((gap1Right && count + rightExtra === 3 && openEnds === 2) || (gap1Left && count + leftExtra === 3 && openEnds === 2)) {
        return 9500;
      }
      if (count === 2) {
        if (openEnds === 2) return 680;
        if (openEnds === 1) return 120;
        return 0;
      }
      return openEnds === 2 ? 40 : (openEnds === 1 ? 10 : 0);
    }

    function evaluateCellFor(testGrid, r, c, color) {
      let total = 0;
      let fours = 0, liveThrees = 0;
      for (const [dr, dc] of DIRS) {
        const s = analyzeAxisPattern(testGrid, r, c, dr, dc, color);
        total += s;
        if (s >= 16500 && s < 1000000) fours++;
        else if (s >= 9500) liveThrees++;
      }
      if (fours >= 2 || (fours >= 1 && liveThrees >= 1)) total += 75000;
      else if (liveThrees >= 2) total += 45000;
      const centerBonus = 14 - (Math.abs(r - 7) + Math.abs(c - 7));
      return total + centerBonus;
    }

    function collectCandidateCells(testGrid) {
      const set = new Set();
      let hasStone = false;
      for (let r = 0; r < GRID_N; r++) {
        for (let c = 0; c < GRID_N; c++) {
          if (testGrid[r][c] === 0) continue;
          hasStone = true;
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              const nr = r + dr, nc = c + dc;
              if (nr >= 0 && nr < GRID_N && nc >= 0 && nc < GRID_N && testGrid[nr][nc] === 0) {
                set.add(nr * GRID_N + nc);
              }
            }
          }
        }
      }
      if (!hasStone) return [{ r: 7, c: 7 }];
      return Array.from(set).map(k => ({ r: Math.floor(k / GRID_N), c: k % GRID_N }));
    }

    function computeBestMoveFor(forColor, diffLevel = 'hard') {
      if (moveHistory.length === 0) return { r: 7, c: 7 };
      if (moveHistory.length === 1 && grid[7][7] === 0) return { r: 7, c: 7 };
      if (moveHistory.length === 1 && grid[7][7] !== 0) {
        const diag = [[6, 6], [6, 8], [8, 6], [8, 8]];
        const pick = diag[Math.floor(Math.random() * diag.length)];
        return { r: pick[0], c: pick[1] };
      }

      const oppColor = forColor === 1 ? 2 : 1;
      const cands = collectCandidateCells(grid);
      const scored = cands.map(({ r, c }) => {
        const atk = evaluateCellFor(grid, r, c, forColor);
        const def = evaluateCellFor(grid, r, c, oppColor);
        return { r, c, atk, def, base: atk * 1.08 + def * 1.02 + Math.random() * 4 };
      }).sort((a, b) => b.base - a.base);

      if (scored[0].atk >= 950000) return scored[0];
      const mustBlockWin = scored.find(x => x.def >= 950000);
      if (mustBlockWin) return mustBlockWin;
      if (scored[0].atk >= 100000) return scored[0];

      if (diffLevel === 'easy') {
        const pool = scored.slice(0, Math.min(4, scored.length));
        return pool[Math.floor(Math.random() * pool.length)];
      }
      if (diffLevel === 'medium') {
        return scored[0];
      }

      const topK = scored.slice(0, Math.min(10, scored.length));
      let best = topK[0];
      let bestFinal = -Infinity;
      for (const cand of topK) {
        grid[cand.r][cand.c] = forColor;
        const oppCands = collectCandidateCells(grid);
        let maxOppThreat = 0;
        for (const oc of oppCands) {
          const oa = evaluateCellFor(grid, oc.r, oc.c, oppColor);
          if (oa > maxOppThreat) maxOppThreat = oa;
        }
        grid[cand.r][cand.c] = 0;
        const net = cand.base - maxOppThreat * 0.85;
        if (net > bestFinal) {
          bestFinal = net;
          best = cand;
        }
      }
      return best;
    }

    function cancelScheduledAIMove() {
      if (aiMoveTimeout) {
        clearTimeout(aiMoveTimeout);
        aiMoveTimeout = null;
      }
      aiThinking = false;
    }

    function scheduleAIMove(targetColor = cfg.aiColor, isOfflineTakeover = false) {
      if (gameOver || matchPaused || aiThinking) return;
      if (targetColor !== 1 && targetColor !== 2) return;
      cancelScheduledAIMove();
      const curGen = matchGen;
      aiThinking = true;
      updateHudUI();
      const delayMs = isOfflineTakeover ? 680 : 420;
      aiMoveTimeout = setTimeout(() => {
        aiMoveTimeout = null;
        if (curGen !== matchGen || gameOver || matchPaused || currentTurn !== targetColor) {
          aiThinking = false;
          updateHudUI();
          return;
        }
        if (isOfflineTakeover) {
          const isHostNow = !!(window.MultiplayerApp && typeof MultiplayerApp.isHost === 'function' && MultiplayerApp.isHost());
          if (!isMultiplayer || !mpOfflineAIColors.has(targetColor) || !isHostNow) {
            aiThinking = false;
            updateHudUI();
            return;
          }
        }
        const diff = isOfflineTakeover ? 'medium' : cfg.difficulty;
        const mv = computeBestMoveFor(targetColor, diff);
        aiThinking = false;
        if (mv) {
          const ok = placeStone(mv.r, mv.c, targetColor, false);
          if (ok && isOfflineTakeover && isMultiplayer && window.MultiplayerApp) {
            MultiplayerApp.sendGameCmd('gomoku', 'place', { r: mv.r, c: mv.c, color: targetColor, byOfflineAI: true });
          }
        } else {
          updateHudUI();
        }
      }, delayMs);
    }

    function maybeTriggerPendingAITurn() {
      if (gameOver || matchPaused || aiThinking || undoWindowActive || undoConsentPending || mpUndoAwaitingRemote) return;
      if (!isMultiplayer) {
        if (cfg.vsAI && currentTurn === cfg.aiColor) {
          scheduleAIMove(cfg.aiColor, false);
        }
        return;
      }
      if (mpOfflineAIColors.has(currentTurn)) {
        const isHostNow = !!(window.MultiplayerApp && typeof MultiplayerApp.isHost === 'function' && MultiplayerApp.isHost());
        if (isHostNow) {
          scheduleAIMove(currentTurn, true);
        }
      }
    }

    // =========================================================================
    // 13. 商业级占星 HUD 刷新、动态单色 SVG 按钮幂等注入与极简自动淡出 Toast
    // =========================================================================
    function ensureHudButtonsInjected() {
      const dock = document.querySelector('#view-game-gomoku .gm2-control-dock');
      if (!dock) return;
      const anchor = dock.querySelector('.gm2-ctrl-divider') || document.getElementById('btn-gomoku-swap') || null;

      if (!document.getElementById('btn-gomoku-save')) {
        const saveBtn = document.createElement('button');
        saveBtn.id = 'btn-gomoku-save';
        saveBtn.type = 'button';
        saveBtn.className = 'gm2-ctrl-btn';
        saveBtn.title = '保存当前对局进度';
        saveBtn.innerHTML = '<svg class="gm2-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg><span id="lbl-gomoku-save">存档</span>';
        saveBtn.addEventListener('click', () => { saveCurrentMatch(); });
        if (anchor) dock.insertBefore(saveBtn, anchor);
        else dock.appendChild(saveBtn);
      }

      if (!document.getElementById('btn-gomoku-mp-pause')) {
        const pauseBtn = document.createElement('button');
        pauseBtn.id = 'btn-gomoku-mp-pause';
        pauseBtn.type = 'button';
        pauseBtn.className = 'gm2-ctrl-btn hidden';
        pauseBtn.title = '暂停或恢复联机对局';
        pauseBtn.innerHTML = '<svg id="ico-gomoku-mp-pause" class="gm2-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg><span id="lbl-gomoku-mp-pause">暂停</span>';
        pauseBtn.addEventListener('click', () => { toggleMultiplayerPause(); });
        if (anchor) dock.insertBefore(pauseBtn, anchor);
        else dock.appendChild(pauseBtn);
      }
    }

    function toggleMultiplayerPause() {
      if (!isMultiplayer || gameOver) return;
      if (typeof playSound === 'function') playSound('click');
      if (window.MultiplayerApp && typeof MultiplayerApp.requestPause === 'function') {
        if (matchPaused) {
          MultiplayerApp.requestPause(false, '五子棋对局恢复');
        } else {
          MultiplayerApp.requestPause(true, '五子棋对局暂停');
        }
      } else {
        showToast('当前联机引擎未就绪暂停功能', 'default');
      }
    }

    function showToast(message, accent = 'default', durationMs = 3200) {
      const logEl = document.getElementById('gomoku-event-log');
      const boxEl = document.getElementById('gomoku-toast-box');
      if (logEl) logEl.innerText = message;
      if (!boxEl) return;

      boxEl.classList.remove('is-accent-purple', 'is-accent-gold');
      if (accent === 'purple') boxEl.classList.add('is-accent-purple');
      else if (accent === 'gold') boxEl.classList.add('is-accent-gold');
      boxEl.classList.add('is-visible');

      if (toastHideTimer) clearTimeout(toastHideTimer);
      toastHideTimer = setTimeout(() => {
        boxEl.classList.remove('is-visible');
        toastHideTimer = null;
      }, durationMs);
    }

    function canLocalSingleUndo() {
      if (!cfg.vsAI || !cfg.allowUndo || cfg.maxUndos <= 0) return false;
      if (getLocalUndoUsed() >= cfg.maxUndos || gameOver || matchPaused || aiThinking || currentTurn !== cfg.humanColor) return false;
      return moveHistory.some(m => m.color === cfg.humanColor);
    }

    function updateHudUI(logMessage, toastAccent = 'default') {
      ensureHudButtonsInjected();
      const bCount = moveHistory.filter(m => m.color === 1).length;
      const wCount = moveHistory.filter(m => m.color === 2).length;
      const elCntB = document.getElementById('cnt-gomoku-black');
      const elCntW = document.getElementById('cnt-gomoku-white');
      if (elCntB) elCntB.innerText = bCount;
      if (elCntW) elCntW.innerText = wCount;

      const roleB = document.getElementById('gomoku-black-role');
      const roleW = document.getElementById('gomoku-white-role');
      const avB = document.getElementById('hud-gomoku-avatar-black');
      const avW = document.getElementById('hud-gomoku-avatar-white');
      const aiBadge = document.getElementById('gomoku-ai-badge');

      if (isMultiplayer && mpPlayerMeta) {
        const bOffline = mpOfflineAIColors.has(1);
        const wOffline = mpOfflineAIColors.has(2);
        const bName = mpPlayerMeta[1].baseName || mpPlayerMeta[1].name;
        const wName = mpPlayerMeta[2].baseName || mpPlayerMeta[2].name;
        if (avB) avB.src = mpPlayerMeta[1].avatar;
        if (avW) avW.src = mpPlayerMeta[2].avatar;
        if (roleB) roleB.innerText = `黑方 · ${bName}${bOffline ? ' [AI代管]' : ''}`;
        if (roleW) roleW.innerText = `白方 · ${wName}${wOffline ? ' [AI代管]' : ''}`;
        if (aiBadge) {
          if (matchPaused) aiBadge.innerText = '联机对局已暂停';
          else if (mpOfflineAIColors.size > 0) aiBadge.innerText = 'AI 临时接管直至重连';
          else aiBadge.innerText = '联机实时对弈';
        }
      } else {
        const gLineup = window.CharacterAppearance ? window.CharacterAppearance.getLineup(2) : null;
        const humanCh = gLineup ? gLineup[0] : { name: 'Aurelius', avatar: 'assets/characters/char1_avatar.png' };
        const rivalCh = gLineup ? gLineup[1] : { name: 'Crimson', avatar: 'assets/characters/char2_avatar.png' };
        const blackCh = (cfg.humanColor === 1) ? humanCh : rivalCh;
        const whiteCh = (cfg.humanColor === 2) ? humanCh : rivalCh;
        if (avB) avB.src = blackCh.avatar;
        if (avW) avW.src = whiteCh.avatar;
        if (roleB) roleB.innerText = cfg.humanColor === 1 ? `黑方 · ${blackCh.name} (你)` : `黑方 · ${blackCh.name} (${cfg.vsAI ? 'AI' : '2P'})`;
        if (roleW) roleW.innerText = cfg.humanColor === 2 ? `白方 · ${whiteCh.name} (你)` : `白方 · ${whiteCh.name} (${cfg.vsAI ? 'AI' : '2P'})`;
        if (aiBadge) aiBadge.innerText = `难度 · ${DIFF_LABELS[cfg.difficulty] || '观星宗师'}`;
      }

      const modeLbl = document.getElementById('gomoku-mode-label');
      const modeShort = cfg.ruleStyle === 'astral' ? '星轨共鸣' : '经典五子';
      if (modeLbl) {
        modeLbl.innerText = cfg.ruleStyle === 'astral' ? '星轨共鸣模式' : '经典纯粹模式';
      }

      const mvCounter = document.getElementById('gomoku-move-counter');
      if (mvCounter) {
        mvCounter.innerText = `第 ${moveHistory.length} 手 · ${modeShort}`;
      }

      const lastCoordEl = document.getElementById('gomoku-last-coord');
      if (lastCoordEl) {
        if (moveHistory.length === 0) {
          lastCoordEl.innerText = '待落子 · 推荐 H8';
        } else {
          const last = moveHistory[moveHistory.length - 1];
          lastCoordEl.innerText = `最近 · ${coordText(last.r, last.c)} (#${moveHistory.length})`;
        }
      }

      // 顶栏当前行动状态胶囊（零彩色 Emoji）
      const turnPill = document.getElementById('lbl-gomoku-turn');
      const turnText = document.getElementById('lbl-gomoku-turn-text');
      const setTurnLabel = (txt, mode) => {
        if (turnText) turnText.innerText = txt;
        else if (turnPill) turnPill.innerText = txt;
        if (turnPill) {
          turnPill.classList.toggle('is-white', mode === 'white');
          turnPill.classList.toggle('is-win', mode === 'win');
        }
      };

      if (gameOver) {
        setTurnLabel('星盘决胜已分', 'win');
      } else if (matchPaused) {
        setTurnLabel(pauseReason ? `已暂停 · ${pauseReason}` : '联机对局已暂停', 'win');
      } else if (undoConsentPending || mpUndoAwaitingRemote) {
        setTurnLabel(mpUndoAwaitingRemote ? '等待对手确认悔棋' : `悔棋裁决中 (${undoConsentSec}s)`, 'black');
      } else if (undoWindowActive) {
        setTurnLabel(`悔棋确认窗 (${undoWindowSec}s)`, 'black');
      } else if (currentTurn === 1) {
        const isOfflineAI = isMultiplayer && mpOfflineAIColors.has(1);
        const msg = isOfflineAI
          ? 'AI 临时接管中 · 黑方'
          : (cfg.humanColor === 1
            ? '轮到你落子 · 黑方'
            : (cfg.vsAI ? 'AI 推演落子中 · 黑方' : '等待对手落子 · 黑方'));
        setTurnLabel(msg, 'black');
      } else {
        const isOfflineAI = isMultiplayer && mpOfflineAIColors.has(2);
        const msg = isOfflineAI
          ? 'AI 临时接管中 · 白方'
          : (cfg.humanColor === 2
            ? '轮到你落子 · 白方'
            : (cfg.vsAI ? 'AI 推演落子中 · 白方' : '等待对手落子 · 白方'));
        setTurnLabel(msg, 'white');
      }

      // 左右对称阵营卡当前回合流光呼吸边框
      const cardB = document.getElementById('card-gomoku-black');
      const cardW = document.getElementById('card-gomoku-white');
      if (cardB) cardB.classList.toggle('is-active-turn', !gameOver && !matchPaused && currentTurn === 1);
      if (cardW) cardW.classList.toggle('is-active-turn', !gameOver && !matchPaused && currentTurn === 2);

      // 联机悔棋等待条
      const waitBar = document.getElementById('gomoku-undo-wait-bar');
      const waitSecEl = document.getElementById('gomoku-undo-wait-sec');
      const waitProgEl = document.getElementById('gomoku-undo-wait-progress');
      if (waitBar) waitBar.classList.toggle('hidden', !undoWindowActive);
      if (waitSecEl) waitSecEl.innerText = `${undoWindowSec}s`;
      if (waitProgEl) waitProgEl.style.width = `${Math.max(0, Math.min(100, (undoWindowSec / 6) * 100))}%`;

      // 右下控制栏按钮状态
      const btnUndo = document.getElementById('btn-gomoku-undo');
      const lblUndo = document.getElementById('lbl-gomoku-undo');
      const cntUndo = document.getElementById('cnt-gomoku-undo-remain');
      if (btnUndo) {
        const remain = Math.max(0, cfg.maxUndos - getLocalUndoUsed());
        const lastIsMine = moveHistory.length > 0 && moveHistory[moveHistory.length - 1].color === cfg.humanColor;
        const canUndo = cfg.vsAI
          ? canLocalSingleUndo()
          : (cfg.allowUndo && remain > 0 && lastIsMine && !undoConsentPending && !mpUndoAwaitingRemote && !gameOver && !matchPaused && (!isMultiplayer || mpOfflineAIColors.size === 0));
        btnUndo.disabled = !canUndo;

        if (!cfg.allowUndo || cfg.maxUndos <= 0) {
          if (lblUndo) lblUndo.innerText = '禁悔';
          if (cntUndo) cntUndo.innerText = '0';
        } else if (mpUndoAwaitingRemote) {
          if (lblUndo) lblUndo.innerText = '等待确认';
          if (cntUndo) cntUndo.innerText = String(remain);
        } else {
          if (lblUndo) lblUndo.innerText = '悔棋';
          if (cntUndo) cntUndo.innerText = String(remain);
        }
      }

      const btnHint = document.getElementById('btn-gomoku-hint');
      if (btnHint) {
        btnHint.disabled = gameOver || matchPaused || aiThinking || undoWindowActive || undoConsentPending || mpUndoAwaitingRemote || currentTurn !== cfg.humanColor;
      }

      const btnNum = document.getElementById('btn-gomoku-num');
      const lblNum = document.getElementById('lbl-gomoku-num');
      if (btnNum) btnNum.classList.toggle('is-active', cfg.showNumbers);
      if (lblNum) lblNum.innerText = cfg.showNumbers ? '标号·开' : '标号·关';

      const btnCam = document.getElementById('btn-gomoku-cam');
      const lblCam = document.getElementById('lbl-gomoku-cam');
      if (btnCam) btnCam.classList.toggle('is-active', isTopView);
      if (lblCam) lblCam.innerText = isTopView ? '俯视锁顶' : '3D 视角';

      const btnPause = document.getElementById('btn-gomoku-mp-pause');
      const lblPause = document.getElementById('lbl-gomoku-mp-pause');
      const icoPause = document.getElementById('ico-gomoku-mp-pause');
      if (btnPause) {
        btnPause.classList.toggle('hidden', !isMultiplayer);
        btnPause.classList.toggle('is-active', matchPaused);
        btnPause.disabled = gameOver;
      }
      if (lblPause) lblPause.innerText = matchPaused ? '恢复' : '暂停';
      if (icoPause) {
        icoPause.innerHTML = matchPaused
          ? '<polygon points="6 4 20 12 6 20 6 4"></polygon>'
          : '<rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect>';
      }

      if (logMessage) {
        showToast(logMessage, toastAccent);
      }
    }

    // =========================================================================
    // 14. 悔棋机制（单机即时安全回撤人机各一步；联机保留对手同意弹窗协议）
    // =========================================================================
    function clearMpUndoAwaitTimer() {
      if (mpUndoAwaitTimeout) {
        clearTimeout(mpUndoAwaitTimeout);
        mpUndoAwaitTimeout = null;
      }
      mpUndoExpectedMoveCount = null;
    }

    function clearUndoTimers() {
      if (undoWindowTimer) { clearInterval(undoWindowTimer); undoWindowTimer = null; }
      if (undoConsentTimer) { clearInterval(undoConsentTimer); undoConsentTimer = null; }
      if (aiUndoTimeout) { clearTimeout(aiUndoTimeout); aiUndoTimeout = null; }
      clearMpUndoAwaitTimer();
      undoWindowActive = false;
      undoWindowSec = 0;
      undoConsentPending = false;
      undoConsentSec = 0;
      undoConsentExpectedMoveCount = null;
      const waitBar = document.getElementById('gomoku-undo-wait-bar');
      if (waitBar) waitBar.classList.add('hidden');
      const consentModal = document.getElementById('modal-gomoku-undo-consent');
      if (consentModal) consentModal.classList.add('hidden');
    }

    function disarmRestartConfirm() {
      restartArmed = false;
      if (restartArmTimer) {
        clearTimeout(restartArmTimer);
        restartArmTimer = null;
      }
      const btn = document.getElementById('btn-gomoku-restart');
      const lbl = document.getElementById('lbl-gomoku-restart');
      if (btn) btn.classList.remove('is-confirm-armed');
      if (lbl) lbl.innerText = '重开';
    }

    function requestRestartConfirm() {
      if (restartArmed) {
        disarmRestartConfirm();
        restart(false);
        return;
      }
      if (typeof playSound === 'function') playSound('click');
      restartArmed = true;
      const btn = document.getElementById('btn-gomoku-restart');
      const lbl = document.getElementById('lbl-gomoku-restart');
      if (btn) btn.classList.add('is-confirm-armed');
      if (lbl) lbl.innerText = '确认重开？';
      showToast('再次点击「确认重开」将重置当前对局', 'gold', 2800);
      if (restartArmTimer) clearTimeout(restartArmTimer);
      restartArmTimer = setTimeout(() => {
        disarmRestartConfirm();
      }, 3000);
    }

    function skipUndoWait(expired = false) {
      if (!undoWindowActive) return;
      if (undoWindowTimer) { clearInterval(undoWindowTimer); undoWindowTimer = null; }
      undoWindowActive = false;
      undoWindowSec = 0;
      if (!expired && typeof playSound === 'function') playSound('click');
      updateHudUI(expired ? '悔棋等待结束，轮到对手落子' : '已确认落子，轮到对手思考');
      maybeTriggerPendingAITurn();
    }

    function refreshLastMoveRingAfterUndo() {
      if (moveHistory.length > 0) {
        const prev = moveHistory[moveHistory.length - 1];
        const wp = gridToWorld(prev.r, prev.c);
        if (lastMoveRing) {
          lastMoveRing.position.set(wp.x, 0.022, wp.z);
          lastMoveRing.material.color.setHex(prev.color === 1 ? 0xC084FC : 0xF3D08B);
          lastMoveRing.visible = true;
        }
      } else if (lastMoveRing) {
        lastMoveRing.visible = false;
      }
    }

    function popOneMove() {
      const last = moveHistory.pop();
      if (!last) return null;
      grid[last.r][last.c] = 0;
      const key = `${last.r},${last.c}`;
      const m = stoneMeshes.get(key);
      if (m && stonesGroup) {
        stonesGroup.remove(m);
        safeDispose(m);
      }
      stoneMeshes.delete(key);
      rebuildStoneInstancedBatch(last.color);
      rebuildContactShadowBatch();
      return last;
    }

    function applyAgreedUndo(prefixLabel = '对手', countForLocal = true, expectedMoveCount = null) {
      if (moveHistory.length === 0) return false;
      if (typeof expectedMoveCount === 'number' && moveHistory.length !== expectedMoveCount) {
        updateHudUI('期间已有新落子，已取消本次悔棋以防错撤新棋', 'gold');
        return false;
      }
      if (typeof playSound === 'function') playSound('open');
      if (hintGroup) hintGroup.visible = false;
      const popped = popOneMove();
      const undoColor = popped ? popped.color : cfg.humanColor;
      undoUsedByColor[undoColor] = (undoUsedByColor[undoColor] || 0) + 1;
      currentTurn = undoColor;
      refreshLastMoveRingAfterUndo();
      lastResCount = scanResonanceSegments();
      const remain = Math.max(0, cfg.maxUndos - (undoUsedByColor[undoColor] || 0));
      updateHudUI(`${prefixLabel}已同意悔棋，撤回上一步${countForLocal ? `（剩余 ${remain}/${cfg.maxUndos} 次）` : ''}`, 'purple');
      return true;
    }

    function renderUndoConsentModal() {
      const secEl = document.getElementById('gomoku-consent-countdown');
      const barEl = document.getElementById('gomoku-consent-progress-bar');
      if (secEl) secEl.innerText = Math.max(0, undoConsentSec);
      if (barEl) barEl.style.width = `${Math.max(0, Math.min(100, (undoConsentSec / 10) * 100))}%`;
    }

    function openUndoConsentModal(expectedMoveCount = null) {
      clearUndoTimers();
      if (moveHistory.length === 0) return false;
      if (typeof expectedMoveCount === 'number' && moveHistory.length !== expectedMoveCount) {
        return false;
      }
      const last = moveHistory[moveHistory.length - 1];
      const coord = coordText(last.r, last.c);
      const sideName = last.color === 1 ? '黑方 · 虚空星核' : '白方 · 月白玉核';

      undoConsentPending = true;
      undoConsentSec = 10;
      undoConsentExpectedMoveCount = typeof expectedMoveCount === 'number' ? expectedMoveCount : moveHistory.length;
      const descEl = document.getElementById('gomoku-undo-consent-desc');
      if (descEl) {
        descEl.innerText = `对手（${sideName}）申请撤销第 ${moveHistory.length} 手（${coord}），请在 10 秒内选择「同意」或「不同意」：`;
      }
      renderUndoConsentModal();
      const modal = document.getElementById('modal-gomoku-undo-consent');
      if (modal) modal.classList.remove('hidden');
      updateHudUI(`对手申请撤销第 ${moveHistory.length} 手（${coord}），请在 10 秒内裁决`, 'purple');

      const curGen = matchGen;
      undoConsentTimer = setInterval(() => {
        if (curGen !== matchGen || !undoConsentPending || gameOver) {
          clearUndoTimers();
          return;
        }
        if (matchPaused) return;
        undoConsentSec--;
        renderUndoConsentModal();
        if (undoConsentSec <= 0) {
          respondUndoConsent(false, true);
        } else {
          updateHudUI();
        }
      }, 1000);
      return true;
    }

    function respondUndoConsent(agreed, timedOut = false, fromNet = false, expectedMoveCountArg = null) {
      if (!undoConsentPending && !fromNet) return;
      if (undoConsentTimer) { clearInterval(undoConsentTimer); undoConsentTimer = null; }
      const expectedMoveCount = typeof expectedMoveCountArg === 'number'
        ? expectedMoveCountArg
        : (fromNet ? mpUndoExpectedMoveCount : undoConsentExpectedMoveCount);
      undoConsentPending = false;
      undoConsentSec = 0;
      undoConsentExpectedMoveCount = null;
      const modal = document.getElementById('modal-gomoku-undo-consent');
      if (modal) modal.classList.add('hidden');

      let effectiveAgreed = !!agreed;
      let isStale = false;
      if (effectiveAgreed && typeof expectedMoveCount === 'number' && moveHistory.length !== expectedMoveCount) {
        effectiveAgreed = false;
        isStale = true;
      }

      if (isMultiplayer && !fromNet && window.MultiplayerApp) {
        MultiplayerApp.sendGameCmd('gomoku', 'undo_resp', {
          agreed: effectiveAgreed,
          timedOut: !!timedOut,
          stale: isStale,
          expectedMoveCount
        });
      }

      if (effectiveAgreed) {
        applyAgreedUndo(fromNet ? '对手' : '你', fromNet, expectedMoveCount);
      } else {
        if (typeof playSound === 'function') playSound('click');
        if (isStale) {
          updateHudUI('期间已有新落子，本次悔棋请求已自动失效', 'gold');
        } else {
          updateHudUI(timedOut ? '10 秒未回应，默认不同意悔棋，对局继续' : '已拒绝悔棋申请，保留当前棋局继续对战');
        }
        maybeTriggerPendingAITurn();
      }
    }

    function undoMove() {
      if (!cfg.allowUndo || getLocalUndoUsed() >= cfg.maxUndos || undoConsentPending || mpUndoAwaitingRemote || aiThinking || gameOver || matchPaused || moveHistory.length === 0) return;

      // 单机人机：直接安全回撤最近人机各一步，扣 1 次悔棋额度
      if (cfg.vsAI) {
        if (!canLocalSingleUndo()) return;
        if (typeof playSound === 'function') playSound('open');
        if (hintGroup) hintGroup.visible = false;

        let poppedCount = 0;
        const last = moveHistory[moveHistory.length - 1];
        if (last && last.color === cfg.aiColor && moveHistory.length >= 2) {
          popOneMove(); // 弹出 AI 最新一手
          popOneMove(); // 弹出玩家上一手
          poppedCount = 2;
        } else if (last && last.color === cfg.humanColor) {
          popOneMove();
          poppedCount = 1;
        } else {
          return;
        }

        undoUsedByColor[cfg.humanColor] = (undoUsedByColor[cfg.humanColor] || 0) + 1;
        currentTurn = cfg.humanColor;
        refreshLastMoveRingAfterUndo();
        lastResCount = scanResonanceSegments();
        const remain = Math.max(0, cfg.maxUndos - getLocalUndoUsed());
        updateHudUI(`已安全回撤最近 ${poppedCount} 步，轮到你重新落子（剩 ${remain}/${cfg.maxUndos} 次）`, 'purple');
        return;
      }

      // 联机模式：向对手发起悔棋确认（携带 expectedMoveCount 防落子竞态 + 15s 超时保护）
      if (isMultiplayer) {
        if (mpOfflineAIColors.size > 0) {
          showToast('对手当前离线由 AI 临时接管，待重连后再申请悔棋', 'gold');
          return;
        }
        const last = moveHistory[moveHistory.length - 1];
        if (!last || last.color !== cfg.humanColor) return;
        if (typeof playSound === 'function') playSound('click');
        const expectedMoveCount = moveHistory.length;
        mpUndoAwaitingRemote = true;
        mpUndoExpectedMoveCount = expectedMoveCount;
        const curGen = matchGen;
        if (mpUndoAwaitTimeout) clearTimeout(mpUndoAwaitTimeout);
        mpUndoAwaitTimeout = setTimeout(() => {
          mpUndoAwaitTimeout = null;
          if (curGen !== matchGen || !mpUndoAwaitingRemote) return;
          mpUndoAwaitingRemote = false;
          mpUndoExpectedMoveCount = null;
          updateHudUI('对方未响应悔棋请求，已自动解除锁定', 'gold');
        }, 15000);
        updateHudUI('已向对手发送悔棋申请，等待对手 10 秒内回应', 'purple');
        if (window.MultiplayerApp) {
          MultiplayerApp.sendGameCmd('gomoku', 'undo_req', { expectedMoveCount, color: cfg.humanColor });
        }
        return;
      }

      if (typeof playSound === 'function') playSound('click');
      openUndoConsentModal(moveHistory.length);
    }

    // =========================================================================
    // 15. 棋局重置、启动入口、视角控制与联机协议注册
    // =========================================================================
    function clearBoardState() {
      matchGen++;
      cancelScheduledAIMove();
      clearUndoTimers();
      disarmRestartConfirm();
      undoUsedByColor = { 1: 0, 2: 0 };
      grid = Array.from({ length: GRID_N }, () => Array(GRID_N).fill(0));
      moveHistory = [];
      currentTurn = 1;
      gameOver = false;
      aiThinking = false;
      lastResCount = { 1: 0, 2: 0 };

      // 复位五连绝杀焦点偏移
      targetLookX = 0;
      targetLookY = 0;
      targetLookZ = 0;
      if (!isTopView) {
        targetPitch = 0.88;
        targetDist = 20.4;
      }

      if (stonesGroup) {
        while (stonesGroup.children.length > 0) {
          const ch = stonesGroup.children.pop();
          safeDispose(ch);
        }
      }
      stoneMeshes.clear();
      [1, 2].forEach(col => {
        const b = instancedStoneBatches[col];
        if (b && b.instMesh) {
          b.instMesh.count = 0;
          b.instMesh.instanceMatrix.needsUpdate = true;
        }
      });
      if (contactShadowInstBatch && contactShadowInstBatch.instMesh) {
        contactShadowInstBatch.instMesh.count = 0;
        contactShadowInstBatch.instMesh.instanceMatrix.needsUpdate = true;
      }
      clearResonanceAndWinFX();

      // 清理残留特效对象（含波纹 shockwaves 与烟花粒子 bursts）
      for (let i = winColumns.length - 1; i >= 0; i--) {
        if (fxGroup) fxGroup.remove(winColumns[i].mesh);
        safeDispose(winColumns[i].mesh);
      }
      winColumns = [];
      for (let i = radialSparks.length - 1; i >= 0; i--) {
        if (fxGroup) fxGroup.remove(radialSparks[i].mesh);
        safeDispose(radialSparks[i].mesh);
      }
      radialSparks = [];
      for (let i = shockwaves.length - 1; i >= 0; i--) {
        if (shockwaves[i] && shockwaves[i].mesh) {
          if (fxGroup) fxGroup.remove(shockwaves[i].mesh);
          safeDispose(shockwaves[i].mesh);
        }
      }
      shockwaves = [];
      while (bursts.length > 0) {
        const fb = bursts.pop();
        if (fb && fb.mesh) {
          if (scene) scene.remove(fb.mesh);
          safeDispose(fb.mesh);
        }
      }

      if (lastMoveRing) lastMoveRing.visible = false;
      if (hoverGroup) hoverGroup.visible = false;
      if (crosshairGroup) crosshairGroup.visible = false;
      if (hintGroup) hintGroup.visible = false;
    }

    function startFreshMatch() {
      clearBoardState();
      mpUndoAwaitingRemote = false;
      const openMsg = cfg.humanColor === 1
        ? '星盘就绪 · 你执黑先手，左键落子，右键拖拽旋转视角'
        : (cfg.vsAI ? '星盘就绪 · AI 执黑先手落子，你执白后手迎战' : '联机开局 · 对手执黑先手，你执白后手迎战');
      updateHudUI(openMsg, cfg.humanColor === 1 ? 'purple' : 'gold');
      maybeTriggerPendingAITurn();
    }

    // =========================================================================
    // 15.5 完整对局序列化、存读档（对接 GameSaveManager）与联机快照原地恢复
    // =========================================================================
    function buildMatchSnapshot() {
      const modeName = cfg.ruleStyle === 'astral' ? '星轨共鸣模式' : '经典纯粹模式';
      const turnName = currentTurn === 1 ? '黑方' : '白方';
      const statusText = gameOver ? '已分胜负' : `轮到${turnName}`;
      const summary = `第 ${moveHistory.length} 手 · ${modeName} · ${statusText}`;
      return {
        version: 1,
        mode: 'gomoku',
        savedAt: Date.now(),
        summary,
        grid: grid.map(row => row.slice()),
        moves: moveHistory.map(m => ({ r: m.r, c: m.c, color: m.color })),
        currentTurn,
        cfg: {
          ruleStyle: cfg.ruleStyle,
          humanColor: cfg.humanColor,
          aiColor: cfg.aiColor,
          difficulty: cfg.difficulty,
          maxUndos: cfg.maxUndos,
          allowUndo: cfg.allowUndo,
          vsAI: cfg.vsAI,
          showNumbers: cfg.showNumbers
        },
        undoUsed: getLocalUndoUsed(),
        undoUsedByColor: {
          1: undoUsedByColor[1] || 0,
          2: undoUsedByColor[2] || 0
        },
        gameOver,
        mpMeta: isMultiplayer ? {
          seatToColor: { 0: mpSeatToColor[0], 1: mpSeatToColor[1] },
          offlineAIColors: Array.from(mpOfflineAIColors),
          playerMeta: mpPlayerMeta ? {
            1: mpPlayerMeta[1] ? { ...mpPlayerMeta[1] } : null,
            2: mpPlayerMeta[2] ? { ...mpPlayerMeta[2] } : null
          } : null
        } : null
      };
    }

    async function saveCurrentMatch() {
      if (typeof playSound === 'function') playSound('click');
      const snap = buildMatchSnapshot();
      try {
        if (window.GameSaveManager && typeof window.GameSaveManager.save === 'function') {
          await window.GameSaveManager.save('gomoku', snap);
        } else {
          localStorage.setItem('ZLL_GAME_SAVE_V1_gomoku', JSON.stringify(snap));
        }
        showToast(`存档成功 · ${snap.summary}`, 'gold', 3400);
        return { ok: true, snapshot: snap };
      } catch (err) {
        showToast('存档失败，请稍后重试', 'purple', 3200);
        return { ok: false, error: String(err && err.message || err) };
      }
    }

    function applyMatchSnapshot(rawSnapshot, options = {}) {
      if (!rawSnapshot || typeof rawSnapshot !== 'object') return false;
      const snap = (rawSnapshot.data && typeof rawSnapshot.data === 'object' && (Array.isArray(rawSnapshot.data.moves) || Array.isArray(rawSnapshot.data.grid)))
        ? rawSnapshot.data
        : rawSnapshot;
      if (!Array.isArray(snap.moves) && !Array.isArray(snap.grid)) {
        showToast('五子棋存档数据无效，无法恢复对局', 'purple');
        return false;
      }
      const isNetworkSync = !!options.isNetworkSync;

      if (!isNetworkSync) {
        // 读档进入单机复盘/续局：退出可能残留的联机状态并关闭菜单弹窗
        if (isMultiplayer && window.MultiplayerApp && typeof MultiplayerApp.getRoom === 'function' && MultiplayerApp.getRoom()) {
          try { MultiplayerApp.leaveCurrentRoom(true); } catch (_) {}
        }
        isMultiplayer = false;
        mpPlayerMeta = null;
        mpUndoAwaitingRemote = false;
        mpOfflineAIColors.clear();
        matchPaused = false;
        pauseReason = '';
        ['modal-load-save', 'modal-victory', 'modal-wizard'].forEach(id => {
          const el = document.getElementById(id);
          if (el) el.classList.add('hidden');
        });
        activateGomokuView();
      } else {
        const gView = document.getElementById('view-game-gomoku');
        if (!gView || gView.classList.contains('hidden')) {
          activateGomokuView();
        } else {
          ensureStageInitialized();
        }
      }

      // 还原规则与玩家配置
      const sc = snap.cfg && typeof snap.cfg === 'object' ? snap.cfg : {};
      cfg.ruleStyle = sc.ruleStyle === 'classic' ? 'classic' : 'astral';
      cfg.maxUndos = typeof sc.maxUndos === 'number' ? Math.max(0, Math.min(3, sc.maxUndos)) : cfg.maxUndos;
      cfg.allowUndo = typeof sc.allowUndo === 'boolean' ? sc.allowUndo : (cfg.maxUndos > 0);
      cfg.showNumbers = typeof sc.showNumbers === 'boolean' ? sc.showNumbers : true;

      if (!isNetworkSync) {
        cfg.humanColor = sc.humanColor === 2 ? 2 : 1;
        cfg.vsAI = sc.vsAI !== false;
        cfg.aiColor = cfg.vsAI ? (cfg.humanColor === 1 ? 2 : 1) : 0;
        cfg.difficulty = (sc.difficulty === 'easy' || sc.difficulty === 'medium' || sc.difficulty === 'hard') ? sc.difficulty : 'hard';
      } else {
        cfg.vsAI = false;
        cfg.aiColor = 0;
        if (snap.mpMeta && snap.mpMeta.seatToColor) {
          const s0 = snap.mpMeta.seatToColor[0] === 2 ? 2 : 1;
          const s1 = snap.mpMeta.seatToColor[1] === 2 ? 2 : 1;
          mpSeatToColor = { 0: s0, 1: s1 };
        }
        if (window.MultiplayerApp && typeof MultiplayerApp.getRoom === 'function') {
          const room = MultiplayerApp.getRoom();
          if (room && Array.isArray(room.seats)) {
            const myPid = typeof MultiplayerApp.getPeerId === 'function' ? MultiplayerApp.getPeerId() : '';
            const mySeat = room.seats.find(s => s && s.occupied && s.peerId === myPid);
            const mySeatIdx = mySeat ? mySeat.seatIdx : 0;
            if (mySeatIdx === 0 || mySeatIdx === 1) {
              cfg.humanColor = mpSeatToColor[mySeatIdx];
            }
            // 强制按最新快照的 mpSeatToColor 重建 mpPlayerMeta，修复换先后重连头像/昵称反转
            const roster = window.GLOBAL_CHIBI_ROSTER || [];
            const s0 = room.seats[0] || { nickname: '1P', charId: 'char1' };
            const s1 = room.seats[1] || { nickname: '2P', charId: 'char2' };
            const ch0 = roster.find(c => c.id === s0.charId) || roster[0] || { name: 'Aurelius', avatar: 'assets/characters/char1_avatar.png' };
            const ch1 = roster.find(c => c.id === s1.charId) || roster[1] || ch0;
            const p0Base = `${ch0.name}·${s0.nickname}${mySeatIdx === 0 ? ' (你)' : ''}`;
            const p1Base = `${ch1.name}·${s1.nickname}${mySeatIdx === 1 ? ' (你)' : ''}`;
            const p0Meta = { name: p0Base, baseName: p0Base, avatar: ch0.avatar, seatIdx: 0 };
            const p1Meta = { name: p1Base, baseName: p1Base, avatar: ch1.avatar, seatIdx: 1 };
            mpPlayerMeta = mpSeatToColor[0] === 1 ? { 1: p0Meta, 2: p1Meta } : { 1: p1Meta, 2: p0Meta };
            if (typeof MultiplayerApp.isSeatOfflineAI === 'function') {
              mpOfflineAIColors.clear();
              [0, 1].forEach(idx => {
                if (MultiplayerApp.isSeatOfflineAI(idx)) {
                  mpOfflineAIColors.add(mpSeatToColor[idx]);
                }
              });
            }
          }
        } else if (snap.mpMeta && snap.mpMeta.playerMeta && snap.mpMeta.playerMeta[1] && snap.mpMeta.playerMeta[2]) {
          mpPlayerMeta = {
            1: { ...snap.mpMeta.playerMeta[1] },
            2: { ...snap.mpMeta.playerMeta[2] }
          };
        }
      }

      // 清空旧盘并静默原地重建所有落子（100% 保留定制黑白子 InstancedMesh 与柔影合批）
      clearBoardState();
      mpUndoAwaitingRemote = false;
      if (snap.undoUsedByColor && typeof snap.undoUsedByColor === 'object') {
        undoUsedByColor = {
          1: Math.max(0, Number(snap.undoUsedByColor[1]) || 0),
          2: Math.max(0, Number(snap.undoUsedByColor[2]) || 0)
        };
      } else {
        const legacyUsed = Math.max(0, Number(snap.undoUsed) || 0);
        undoUsedByColor = {
          1: cfg.humanColor === 1 ? legacyUsed : 0,
          2: cfg.humanColor === 2 ? legacyUsed : 0
        };
      }

      let movesList = [];
      if (Array.isArray(snap.moves) && snap.moves.length > 0) {
        movesList = snap.moves;
      } else if (Array.isArray(snap.grid)) {
        for (let r = 0; r < GRID_N; r++) {
          const row = snap.grid[r];
          if (!Array.isArray(row)) continue;
          for (let c = 0; c < GRID_N; c++) {
            const v = row[c];
            if (v === 1 || v === 2) movesList.push({ r, c, color: v });
          }
        }
      }

      for (let i = 0; i < movesList.length; i++) {
        const mv = movesList[i];
        if (!mv) continue;
        const r = Number(mv.r), c = Number(mv.c), color = mv.color === 2 ? 2 : (mv.color === 1 ? 1 : 0);
        if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || r >= GRID_N || c < 0 || c >= GRID_N) continue;
        if ((color !== 1 && color !== 2) || grid[r][c] !== 0) continue;

        grid[r][c] = color;
        const moveNum = moveHistory.length + 1;
        const grp = createStoneGroup(color, moveNum);
        const w = gridToWorld(r, c);
        grp.position.set(w.x, 0.14, w.z);
        if (stonesGroup) stonesGroup.add(grp);
        stoneMeshes.set(`${r},${c}`, grp);

        const entry = { r, c, color, mesh: grp, dropStartMs: 0, dropDone: true };
        moveHistory.push(entry);

        // 稳态棋子剥离交由 InstancedMesh 批处理渲染，并冻结静止矩阵
        const shNode = grp.userData && grp.userData.contactShadowNode;
        const bodyNode = grp.userData && grp.userData.bodyNode;
        if (contactShadowInstBatch) {
          if (shNode && shNode.parent === grp) grp.remove(shNode);
          grp.userData.contactShadowNode = null;
        } else if (shNode) {
          shNode.position.set(-0.04, -0.137, -0.05);
          shNode.scale.setScalar(1.0);
        }
        if (instancedStoneBatches[color]) {
          if (bodyNode && bodyNode.parent === grp) grp.remove(bodyNode);
          grp.userData.bodyNode = null;
        }
        if (grp.userData && grp.userData.numPlaneNode) {
          grp.userData.numPlaneNode.visible = cfg.showNumbers;
        }
        freezeStaticSubtree(grp);
      }

      // 一次性刷新黑白子与柔影 InstancedMesh 硬件合批
      rebuildStoneInstancedBatch(1);
      rebuildStoneInstancedBatch(2);
      rebuildContactShadowBatch();

      // 还原最后一步光环与三连共鸣光束
      refreshLastMoveRingAfterUndo();
      lastResCount = scanResonanceSegments();

      currentTurn = (snap.currentTurn === 1 || snap.currentTurn === 2)
        ? snap.currentTurn
        : (moveHistory.length % 2 === 0 ? 1 : 2);
      gameOver = !!snap.gameOver;

      const msg = isNetworkSync
        ? `已同步最新联机对局快照 · 第 ${moveHistory.length} 手`
        : `已读取存档 · ${snap.summary || `第 ${moveHistory.length} 手`}`;
      updateHudUI(msg, currentTurn === 1 ? 'purple' : 'gold');

      // 若未结束且轮到 AI 或掉线代管 AI，原地无缝续接
      maybeTriggerPendingAITurn();
      return true;
    }

    function loadFromSave(snapshot) {
      if (!snapshot) return false;
      if (typeof playSound === 'function') playSound('open');
      return applyMatchSnapshot(snapshot, { isNetworkSync: false });
    }

    function activateGomokuView() {
      const mView = document.getElementById('view-menu');
      const aView = document.getElementById('view-game-aero');
      const tView = document.getElementById('view-game-tycoon');
      const gView = document.getElementById('view-game-gomoku');
      if (mView) mView.classList.add('hidden');
      if (aView) aView.classList.add('hidden');
      if (tView) tView.classList.add('hidden');
      if (gView) gView.classList.remove('hidden');

      isTopView = false;
      camYaw = targetYaw = 0;
      camPitch = targetPitch = 0.88;
      camDist = targetDist = 20.4;
      camLookX = targetLookX = 0;
      camLookY = targetLookY = 0;
      camLookZ = targetLookZ = 0;

      if (typeof buildLakeFireflies === 'function') {
        buildLakeFireflies('gomoku-ambient-fireflies');
      }
      ensureStageInitialized();
      ensureHudButtonsInjected();
      syncQualitySettings(true);
      onResize();
      resetMeteorScheduler(performance.now());
    }

    function launchFromWizard() {
      isMultiplayer = false;
      mpPlayerMeta = null;
      mpUndoAwaitingRemote = false;
      mpOfflineAIColors.clear();
      matchPaused = false;
      pauseReason = '';

      const styleEl = document.querySelector('input[name="gomoku-rule-style"]:checked');
      const sideEl = document.getElementById('sel-gomoku-side');
      const diffEl = document.getElementById('sel-gomoku-diff');
      const undoLimitEl = document.getElementById('sel-gomoku-undo-limit');
      const numEl = document.getElementById('chk-gomoku-numbers');

      cfg.ruleStyle = styleEl ? styleEl.value : 'astral';
      cfg.humanColor = sideEl && sideEl.value === '2' ? 2 : 1;
      cfg.aiColor = cfg.humanColor === 1 ? 2 : 1;
      cfg.difficulty = diffEl ? diffEl.value : 'hard';
      const parsedLimit = undoLimitEl ? parseInt(undoLimitEl.value, 10) : 3;
      cfg.maxUndos = Number.isNaN(parsedLimit) ? 3 : Math.max(0, Math.min(3, parsedLimit));
      cfg.allowUndo = cfg.maxUndos > 0;
      cfg.vsAI = true;
      cfg.showNumbers = numEl ? numEl.checked : true;

      if (typeof playSound === 'function') playSound('open');
      activateGomokuView();
      startFreshMatch();
    }

    function resolveColorBySeatIdx(seatIdx) {
      if (typeof seatIdx === 'number' && (mpSeatToColor[seatIdx] === 1 || mpSeatToColor[seatIdx] === 2)) {
        return mpSeatToColor[seatIdx];
      }
      return cfg.humanColor === 1 ? 2 : 1;
    }

    function launchMultiplayer(room) {
      registerMultiplayerHooks();
      isMultiplayer = true;
      mpUndoAwaitingRemote = false;
      mpOfflineAIColors.clear();
      matchPaused = !!(window.MultiplayerApp && typeof MultiplayerApp.isMatchPaused === 'function' && MultiplayerApp.isMatchPaused());
      pauseReason = matchPaused ? '五子棋对局暂停' : '';

      const rules = room.rules || {};
      cfg.ruleStyle = rules.ruleStyle || 'astral';
      cfg.maxUndos = typeof rules.maxUndos === 'number' ? rules.maxUndos : 3;
      cfg.allowUndo = cfg.maxUndos > 0;
      cfg.vsAI = false;
      cfg.aiColor = 0;
      cfg.showNumbers = rules.showNumbers !== false;

      const hostColor = rules.hostColor === 2 ? 2 : 1;
      const guestColor = hostColor === 1 ? 2 : 1;
      mpSeatToColor = { 0: hostColor, 1: guestColor };

      const myPid = window.MultiplayerApp ? MultiplayerApp.getPeerId() : '';
      const mySeat = room.seats.find(s => s.occupied && s.peerId === myPid);
      const mySeatIdx = mySeat ? mySeat.seatIdx : 0;
      cfg.humanColor = (mySeatIdx === 0) ? hostColor : guestColor;

      if (window.MultiplayerApp && typeof MultiplayerApp.isSeatOfflineAI === 'function') {
        [0, 1].forEach(idx => {
          if (MultiplayerApp.isSeatOfflineAI(idx)) {
            mpOfflineAIColors.add(mpSeatToColor[idx]);
          }
        });
      }

      const roster = window.GLOBAL_CHIBI_ROSTER || [];
      const s0 = room.seats[0] || { nickname: '1P', charId: 'char1' };
      const s1 = room.seats[1] || { nickname: '2P', charId: 'char2' };
      const ch0 = roster.find(c => c.id === s0.charId) || roster[0] || { name: 'Aurelius', avatar: 'assets/characters/char1_avatar.png' };
      const ch1 = roster.find(c => c.id === s1.charId) || roster[1] || ch0;

      const p0Base = `${ch0.name}·${s0.nickname}${mySeatIdx === 0 ? ' (你)' : ''}`;
      const p1Base = `${ch1.name}·${s1.nickname}${mySeatIdx === 1 ? ' (你)' : ''}`;
      const p0Meta = { name: p0Base, baseName: p0Base, avatar: ch0.avatar, seatIdx: 0 };
      const p1Meta = { name: p1Base, baseName: p1Base, avatar: ch1.avatar, seatIdx: 1 };
      mpPlayerMeta = hostColor === 1 ? { 1: p0Meta, 2: p1Meta } : { 1: p1Meta, 2: p0Meta };

      if (typeof playSound === 'function') playSound('open');
      activateGomokuView();
      startFreshMatch();
    }

    function exitToMenu() {
      if (typeof playSound === 'function') playSound('click');
      resetMeteorScheduler(performance.now());
      disarmRestartConfirm();
      if (isMultiplayer && window.MultiplayerApp && MultiplayerApp.getRoom()) {
        MultiplayerApp.leaveCurrentRoom(false);
      }
      isMultiplayer = false;
      mpPlayerMeta = null;
      mpUndoAwaitingRemote = false;
      mpOfflineAIColors.clear();
      matchPaused = false;
      pauseReason = '';
      matchGen++;
      cancelScheduledAIMove();
      clearUndoTimers();
      aiThinking = false;
      stopRenderLoop();
      const gView = document.getElementById('view-game-gomoku');
      const mView = document.getElementById('view-menu');
      if (gView) gView.classList.add('hidden');
      if (mView) mView.classList.remove('hidden');
    }

    function toggleCamera() {
      if (typeof playSound === 'function') playSound('click');
      isTopView = !isTopView;
      targetLookX = 0;
      targetLookY = 0;
      targetLookZ = 0;
      if (isTopView) {
        targetYaw = 0;
        targetPitch = 1.568;
        targetDist = 19.6;
      } else {
        targetYaw = 0;
        targetPitch = 0.88;
        targetDist = 20.4;
      }
      updateHudUI(isTopView ? '已切换至垂直正交俯视视角' : '已切换至 3D 占星星盘视角（右键拖拽旋转）');
    }

    function toggleMoveNumbers() {
      if (typeof playSound === 'function') playSound('click');
      cfg.showNumbers = !cfg.showNumbers;
      stoneMeshes.forEach(grp => {
        grp.children.forEach(ch => {
          if (ch.userData && ch.userData.isNumLabel) ch.visible = cfg.showNumbers;
        });
      });
      updateHudUI(`棋子步数标号已${cfg.showNumbers ? '开启' : '隐藏'}`);
    }

    function showHint() {
      if (gameOver || matchPaused || aiThinking || undoWindowActive || undoConsentPending || mpUndoAwaitingRemote || currentTurn !== cfg.humanColor) return;
      if (typeof playSound === 'function') playSound('resonance');
      const mv = computeBestMoveFor(cfg.humanColor, 'hard');
      if (!mv || !hintGroup) return;
      const wp = gridToWorld(mv.r, mv.c);
      hintGroup.position.set(wp.x, 0.04, wp.z);
      hintGroup.visible = true;
      updateHudUI(`星象推演 · 建议落子要点 ${coordText(mv.r, mv.c)}`, 'gold');
    }

    function swapAndRestart(fromNet = false) {
      if (matchPaused) {
        if (!fromNet) showToast('对局暂停中，请先恢复对局后再换先重开', 'gold');
        return;
      }
      if (typeof playSound === 'function') playSound('open');
      disarmRestartConfirm();
      cfg.humanColor = cfg.humanColor === 1 ? 2 : 1;
      if (cfg.vsAI) cfg.aiColor = cfg.humanColor === 1 ? 2 : 1;
      if (isMultiplayer && mpPlayerMeta) {
        const tmp = mpPlayerMeta[1];
        mpPlayerMeta[1] = mpPlayerMeta[2];
        mpPlayerMeta[2] = tmp;
        const tmpC = mpSeatToColor[0];
        mpSeatToColor[0] = mpSeatToColor[1];
        mpSeatToColor[1] = tmpC;
        if (mpOfflineAIColors.size > 0) {
          const flipped = Array.from(mpOfflineAIColors).map(c => (c === 1 ? 2 : 1));
          mpOfflineAIColors.clear();
          flipped.forEach(c => mpOfflineAIColors.add(c));
        }
        if (!fromNet && window.MultiplayerApp) {
          MultiplayerApp.sendGameCmd('gomoku', 'rematch_swap', {});
        }
      }
      startFreshMatch();
    }

    function restart(fromNet = false) {
      if (typeof playSound === 'function') playSound('open');
      disarmRestartConfirm();
      if (isMultiplayer && !fromNet && window.MultiplayerApp) {
        MultiplayerApp.sendGameCmd('gomoku', 'rematch_same', {});
      }
      const mView = document.getElementById('view-menu');
      const aView = document.getElementById('view-game-aero');
      const gView = document.getElementById('view-game-gomoku');
      if (mView) mView.classList.add('hidden');
      if (aView) aView.classList.add('hidden');
      if (gView) gView.classList.remove('hidden');
      ensureStageInitialized();
      startFreshMatch();
    }

    // 联机不断局 + 掉线 AI 代管直至重连 + 暂停 + 快照恢复协议注册
    function registerMultiplayerHooks() {
      if (mpHooksRegistered || !window.MultiplayerApp) return;
      mpHooksRegistered = true;

      if (typeof MultiplayerApp.registerSnapshotProvider === 'function') {
        MultiplayerApp.registerSnapshotProvider('gomoku', () => buildMatchSnapshot());
      }

      if (typeof MultiplayerApp.registerGameHandler === 'function') {
        MultiplayerApp.registerGameHandler('gomoku', (action, data = {}) => {
          if (!isMultiplayer && action !== '__state_snapshot_apply__') return;

          // 掉线不判负、不退局：由 AI 临时接管直至重连
          if (action === '__seat_ai_takeover__' || action === '__seat_takeover__') {
            const targetColor = resolveColorBySeatIdx(data.seatIdx);
            mpOfflineAIColors.add(targetColor);
            if (mpUndoAwaitingRemote) {
              mpUndoAwaitingRemote = false;
              clearMpUndoAwaitTimer();
            }
            const nick = data.nickname || (targetColor === 1 ? '黑方' : '白方');
            const hostHint = data.isHostMigrated ? '（已自动顺位接管主持）' : '';
            updateHudUI(`对手【${nick}】已掉线，由 AI 临时接管直至重连${hostHint}`, targetColor === 1 ? 'purple' : 'gold');
            maybeTriggerPendingAITurn();
            return;
          }

          // 重连归队：撤销 AI 临时接管，恢复真人执棋
          if (action === '__seat_reconnected__') {
            const targetColor = resolveColorBySeatIdx(data.seatIdx);
            mpOfflineAIColors.delete(targetColor);
            if (aiThinking && currentTurn === targetColor) {
              cancelScheduledAIMove();
            }
            const nick = data.nickname || (targetColor === 1 ? '黑方' : '白方');
            updateHudUI(`欢迎【${nick}】重连归队，已恢复真人执棋`, 'gold');
            return;
          }

          // 联机暂停 / 恢复：冻结或续接落子、AI 思考与悔棋倒计时
          if (action === '__match_paused__') {
            const nextPaused = !!data.paused;
            matchPaused = nextPaused;
            pauseReason = nextPaused ? (data.reason || '五子棋对局暂停') : '';
            if (matchPaused) {
              cancelScheduledAIMove();
              if (hoverGroup) hoverGroup.visible = false;
              if (crosshairGroup) crosshairGroup.visible = false;
              const byText = data.byNickname ? `（由 ${data.byNickname} 发起）` : '';
              updateHudUI(`对局已暂停${byText}，等待恢复后继续`, 'gold');
            } else {
              updateHudUI('对局已恢复，继续星盘对弈', currentTurn === 1 ? 'purple' : 'gold');
              maybeTriggerPendingAITurn();
            }
            return;
          }

          // 重连玩家收到主持下发的完整五子棋快照，原地无缝重建棋盘
          if (action === '__state_snapshot_apply__') {
            const snap = (data && data.snapshot && typeof data.snapshot === 'object') ? data.snapshot : data;
            if (snap && typeof snap === 'object') {
              isMultiplayer = true;
              applyMatchSnapshot(snap, { isNetworkSync: true });
            }
            return;
          }

          if (action === 'place') {
            if (matchPaused || gameOver) return;
            const r = Number(data.r);
            const c = Number(data.c);
            const col = data.color === 2 ? 2 : (data.color === 1 ? 1 : 0);
            if (col !== currentTurn) return;
            if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || r >= GRID_N || c < 0 || c >= GRID_N) return;
            if (grid[r][c] !== 0) return;
            placeStone(r, c, col, false);
          } else if (action === 'undo_req') {
            const expectedMoveCount = (typeof data.expectedMoveCount === 'number') ? data.expectedMoveCount : null;
            const reqColor = (data.color === 1 || data.color === 2) ? data.color : null;
            const last = moveHistory.length > 0 ? moveHistory[moveHistory.length - 1] : null;
            const isStale = gameOver || matchPaused || !last
              || (expectedMoveCount !== null && moveHistory.length !== expectedMoveCount)
              || (reqColor !== null && last.color !== reqColor);
            if (isStale) {
              if (window.MultiplayerApp) {
                MultiplayerApp.sendGameCmd('gomoku', 'undo_resp', {
                  agreed: false,
                  timedOut: false,
                  stale: true,
                  expectedMoveCount
                });
              }
              return;
            }
            openUndoConsentModal(expectedMoveCount !== null ? expectedMoveCount : moveHistory.length);
          } else if (action === 'undo_resp') {
            const expCnt = (typeof data.expectedMoveCount === 'number') ? data.expectedMoveCount : mpUndoExpectedMoveCount;
            mpUndoAwaitingRemote = false;
            clearMpUndoAwaitTimer();
            if (data.stale) {
              updateHudUI('期间已有新落子，本次悔棋请求已自动取消', 'gold');
              return;
            }
            respondUndoConsent(!!data.agreed, !!data.timedOut, true, expCnt);
          } else if (action === 'rematch_swap') {
            if (typeof closeModal === 'function') closeModal('modal-victory');
            swapAndRestart(true);
          } else if (action === 'rematch_same') {
            if (typeof closeModal === 'function') closeModal('modal-victory');
            restart(true);
          }
        });
      }
    }

    registerMultiplayerHooks();
    if (document.readyState === 'loading') {
      window.addEventListener('DOMContentLoaded', () => {
        ensureHudButtonsInjected();
        registerMultiplayerHooks();
      });
    } else {
      ensureHudButtonsInjected();
    }

    return {
      launchFromWizard,
      launchMultiplayer,
      exitToMenu,
      toggleCamera,
      toggleMoveNumbers,
      undoMove,
      skipUndoWait,
      respondUndoConsent,
      receiveOpponentUndoRequest: openUndoConsentModal,
      showHint,
      swapAndRestart,
      restart,
      requestRestartConfirm,
      saveCurrentMatch,
      loadFromSave,
      buildMatchSnapshot,
      toggleMultiplayerPause,
      spawnMeteor,
      applyQualityTier: (tier) => applyQualitySettings(true, tier),
      syncQualitySettings: () => syncQualitySettings(true),
      _debugState: () => ({
        version: '2.0',
        grid,
        moves: moveHistory.map(m => ({ r: m.r, c: m.c, color: m.color })),
        currentTurn,
        gameOver,
        undoUsed: getLocalUndoUsed(),
        undoUsedByColor: { 1: undoUsedByColor[1] || 0, 2: undoUsedByColor[2] || 0 },
        maxUndos: cfg.maxUndos,
        undoWindowActive,
        undoWindowSec,
        undoConsentPending,
        undoConsentSec,
        restartArmed,
        isMultiplayer,
        matchPaused,
        pauseReason,
        mpOfflineAIColors: Array.from(mpOfflineAIColors),
        mpSeatToColor: { 0: mpSeatToColor[0], 1: mpSeatToColor[1] },
        hasSaveBtn: !!document.getElementById('btn-gomoku-save'),
        hasPauseBtn: !!document.getElementById('btn-gomoku-mp-pause'),
        cfg,
        stoneCount: stoneMeshes.size,
        perf: {
          qualityTier: activeQualityTier,
          pixelRatio: activePixelRatio,
          shadowMapEnabled: renderer ? !!renderer.shadowMap.enabled : false,
          instancedBlackActive: !!instancedStoneBatches[1],
          instancedWhiteActive: !!instancedStoneBatches[2],
          instancedBlackCount: instancedStoneBatches[1] && instancedStoneBatches[1].instMesh ? instancedStoneBatches[1].instMesh.count : 0,
          instancedWhiteCount: instancedStoneBatches[2] && instancedStoneBatches[2].instMesh ? instancedStoneBatches[2].instMesh.count : 0,
          contactShadowCount: contactShadowInstBatch && contactShadowInstBatch.instMesh ? contactShadowInstBatch.instMesh.count : 0
        },
        meteorPaletteCount: getRosterMeteorPalette().length,
        activeMeteors: meteorList.length,
        nextMeteorInSec: Number(Math.max(0, (meteorNextAtMs - performance.now()) / 1000).toFixed(2)),
        externalAssets: {
          probed: externalAssets.probed,
          boardBase: externalAssets.boardBase,
          stoneBlack: externalAssets.stoneBlack,
          stoneWhite: externalAssets.stoneWhite,
          sunOrb: externalAssets.sunOrb,
          moonOrb: externalAssets.moonOrb,
          skybox: externalAssets.skybox,
          paths: EXTERNAL_ASSET_PATHS
        }
      })
    };
  })();
})();
