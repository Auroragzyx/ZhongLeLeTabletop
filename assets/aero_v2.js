/* ============================================================================
 * 《日夜飞行棋 2.0 · 星湖秘境》商业级 3D 对局引擎 (assets/aero_v2.js)
 * ----------------------------------------------------------------------------
 * 100% 完整保留原飞行棋棋盘几何布局、52格环道与4色起飞/冲刺/捷径/连跳/叠机/踩踏/
 * 日夜轮换与奖惩/开局定序/终局投票/观众快进/联机协议 (MultiplayerApp 'aero')。
 *
 * 2.0 商业级重塑亮点：
 *  - 真·昼夜双态视觉革命：白昼晴空云海 vs 极夜星月湖畔双层交叉淡入 + 1.0s 扫光横幅
 *  - 纯 GPU ShaderMaterial 动态昼夜底板（告别 120MB/s CPU 纹理上传）
 *  - 棋盘轻 3D 化：暗金倒角 ExtrudeGeometry 外框 + InstancedMesh 76 枚鎏金踏步环 +
 *    四角停机坪立体发光圆台 + 中央旋转 3D 鎏金星冠雕塑
 *  - PMREMGenerator 程序化环境反射 + ACESFilmicToneMapping + 强 Rim Light + 高对比底座环
 *  - 8 处外部精美 .glb 模型 & 360° 天空盒一键自动静默替换挂点（0 控制台报错）
 *  - 三大派对爽感神器：发光抛物弧线落点预览 / 弹性微运镜+浮空艺术字 / 常驻 1x/2x 加速
 * ============================================================================ */

(function (global) {
  'use strict';

  const AeroApp = (() => {
    // =========================================================================
    // 1. 经典十字飞行棋盘精确坐标与规则常量（铁律：100% 保留原坐标与走法）
    // =========================================================================
    const BOARD_WORLD_SIZE = 15.0; // Three.js 世界宽度: -7.5 ~ +7.5
    const BASE_PLAYERS = ['blue', 'yellow', 'purple', 'pink'];
    const TILE_CYCLE = ['blue', 'yellow', 'purple', 'pink'];

    function gridToWorld(gx, gy) {
      return {
        x: ((gx / 17) - 0.5) * BOARD_WORLD_SIZE,
        z: ((gy / 17) - 0.5) * BOARD_WORLD_SIZE
      };
    }

    // 2.0 宝石珐琅高饱和浓郁配色（深邃天青蓝 / 浓郁曜金黄 / 饱满幻梦紫 / 明快玫樱粉）
    const COLOR_MAP = {
      blue: {
        main: '#0272B8',
        enamelHi: '#0996DC',
        enamelLo: '#02457A',
        dark: '#075985',
        light: '#BAE6FD',
        rim: '#38BDF8',
        hex: 0x0EA5E9,
        glowHex: 0x38BDF8
      },
      yellow: {
        main: '#DE9E04',
        enamelHi: '#F5BC0B',
        enamelLo: '#A66A00',
        dark: '#854D0E',
        light: '#FEF08A',
        rim: '#FACC15',
        hex: 0xEAB308,
        glowHex: 0xFACC15
      },
      purple: {
        main: '#7C3AED',
        enamelHi: '#8B2CF5',
        enamelLo: '#551CA8',
        dark: '#4C1D95',
        light: '#E9D5FF',
        rim: '#C084FC',
        hex: 0x8B5CF6,
        glowHex: 0xC084FC
      },
      pink: {
        main: '#DB2777',
        enamelHi: '#E83A8A',
        enamelLo: '#961449',
        dark: '#831843',
        light: '#FCE7F3',
        rim: '#F472B6',
        hex: 0xEC4899,
        glowHex: 0xF472B6
      }
    };

    // 外环 52 格精确坐标 (0..51 顺时针，与原版完全一致)
    const TRACK_GRID_COORDS = [
      [5.35, 1.35], // 0: Blue Top-Left chamfer
      [6.5,  1.0],  // 1: Yellow
      [7.5,  1.0],  // 2: Purple
      [8.5,  1.0],  // 3: Pink (North Sprint Entrance)
      [9.5,  1.0],  // 4: Blue
      [10.5, 1.0],  // 5: Yellow
      [11.65,1.35], // 6: Purple Top-Right chamfer (Purple Start Tile!)
      [12.0, 2.5],  // 7: Pink
      [12.0, 3.5],  // 8: Blue
      [11.55,4.55], // 9: Yellow (Top-Right Elbow upper-left)
      [12.45,5.45], // 10: Purple (Top-Right Elbow lower-right -> Purple Shortcut Down!)
      [13.5, 5.0],  // 11: Pink
      [14.5, 5.0],  // 12: Blue
      [15.65,5.35], // 13: Yellow Right-Arm Top chamfer
      [16.0, 6.5],  // 14: Purple
      [16.0, 7.5],  // 15: Pink
      [16.0, 8.5],  // 16: Blue (East Sprint Entrance)
      [16.0, 9.5],  // 17: Yellow
      [16.0, 10.5], // 18: Purple
      [15.65,11.65],// 19: Pink Bottom-Right chamfer (Pink Start Tile!)
      [14.5, 12.0], // 20: Blue
      [13.5, 12.0], // 21: Yellow
      [12.45,11.55],// 22: Purple (Bottom-Right Elbow upper-right)
      [11.55,12.45],// 23: Pink (Bottom-Right Elbow lower-left -> Pink Shortcut Left!)
      [12.0, 13.5], // 24: Blue
      [12.0, 14.5], // 25: Yellow
      [11.65,15.65],// 26: Purple Bottom-Right chamfer
      [10.5, 16.0], // 27: Pink
      [9.5,  16.0], // 28: Blue
      [8.5,  16.0], // 29: Yellow (South Sprint Entrance)
      [7.5,  16.0], // 30: Purple
      [6.5,  16.0], // 31: Pink
      [5.35, 15.65],// 32: Blue Bottom-Left chamfer (Blue Start Tile!)
      [5.0,  14.5], // 33: Yellow
      [5.0,  13.5], // 34: Purple
      [5.45, 12.45],// 35: Pink (Bottom-Left Elbow lower-right)
      [4.55, 11.55],// 36: Blue (Bottom-Left Elbow upper-left -> Blue Shortcut Up!)
      [3.5,  12.0], // 37: Yellow
      [2.5,  12.0], // 38: Purple
      [1.35, 11.65],// 39: Pink Left-Arm Bottom chamfer
      [1.0,  10.5], // 40: Blue
      [1.0,  9.5],  // 41: Yellow
      [1.0,  8.5],  // 42: Purple (West Sprint Entrance)
      [1.0,  7.5],  // 43: Pink
      [1.0,  6.5],  // 44: Blue
      [1.35, 5.35], // 45: Yellow Left-Arm Top chamfer (Yellow Start Tile!)
      [2.5,  5.0],  // 46: Purple
      [3.5,  5.0],  // 47: Pink
      [4.55, 5.45], // 48: Blue (Top-Left Elbow lower-left)
      [5.45, 4.55], // 49: Yellow (Top-Left Elbow upper-right -> Yellow Shortcut Right!)
      [5.0,  3.5],  // 50: Purple
      [5.0,  2.5]   // 51: Pink
    ];

    const FACTIONS_CONFIG = {
      blue: {
        name: '1P 蓝羽夜鸮 (你)',
        hangars: [[1.25, 14.25], [2.75, 14.25], [1.25, 15.75], [2.75, 15.75]],
        hangarArrowDir: 'right',
        readySpot: [4.15, 16.05],
        startTile: 32,
        shortcutTrigger: 36,
        shortcutDest: 48,
        sprintGate: 16,
        runway: [[14.52, 8.5], [13.55, 8.5], [12.58, 8.5], [11.61, 8.5], [10.64, 8.5], [9.52, 8.5]],
        faceRotationY: 0.36
      },
      yellow: {
        name: '2P 晨曦灵雀 (AI)',
        hangars: [[1.25, 1.25], [2.75, 1.25], [1.25, 2.75], [2.75, 2.75]],
        hangarArrowDir: 'down',
        readySpot: [0.95, 4.15],
        startTile: 45,
        shortcutTrigger: 49,
        shortcutDest: 9,
        sprintGate: 29,
        runway: [[8.5, 14.52], [8.5, 13.55], [8.5, 12.58], [8.5, 11.61], [8.5, 10.64], [8.5, 9.52]],
        faceRotationY: 0.42
      },
      purple: {
        name: '3P 冥夜紫鸦 (AI)',
        hangars: [[14.25, 1.25], [15.75, 1.25], [14.25, 2.75], [15.75, 2.75]],
        hangarArrowDir: 'left',
        readySpot: [12.85, 0.95],
        startTile: 6,
        shortcutTrigger: 10,
        shortcutDest: 22,
        sprintGate: 42,
        runway: [[2.48, 8.5], [3.45, 8.5], [4.42, 8.5], [5.39, 8.5], [6.36, 8.5], [7.48, 8.5]],
        faceRotationY: -0.42
      },
      pink: {
        name: '4P 霞光粉鹦 (AI)',
        hangars: [[14.25, 14.25], [15.75, 14.25], [14.25, 15.75], [15.75, 15.75]],
        hangarArrowDir: 'up',
        readySpot: [16.05, 12.85],
        startTile: 19,
        shortcutTrigger: 23,
        shortcutDest: 35,
        sprintGate: 3,
        runway: [[8.5, 2.48], [8.5, 3.45], [8.5, 4.42], [8.5, 5.39], [8.5, 6.36], [8.5, 7.48]],
        faceRotationY: -0.36
      }
    };

    // 外部精美模型与 360° 天空盒标准自动替换挂点清单
    const EXTERNAL_ASSET_SLOTS = {
      piece_blue:   'assets/models/aero/piece_blue.glb',
      piece_yellow: 'assets/models/aero/piece_yellow.glb',
      piece_purple: 'assets/models/aero/piece_purple.glb',
      piece_pink:   'assets/models/aero/piece_pink.glb',
      center_crown: 'assets/models/aero/center_crown.glb',
      board_frame:  'assets/models/aero/board_frame.glb',
      sky_day:      null,
      sky_night:    null
    };

    // 定制 SVG 图标常量（彻底告别彩色 Emoji）
    const SVG_SUN = '<svg class="aero-svg-icon aero-svg-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4.5"></circle><line x1="12" y1="2.2" x2="12" y2="4.5"></line><line x1="12" y1="19.5" x2="12" y2="21.8"></line><line x1="4.9" y1="4.9" x2="6.6" y2="6.6"></line><line x1="17.4" y1="17.4" x2="19.1" y2="19.1"></line><line x1="2.2" y1="12" x2="4.5" y2="12"></line><line x1="19.5" y1="12" x2="21.8" y2="12"></line><line x1="4.9" y1="19.1" x2="6.6" y2="17.4"></line><line x1="17.4" y1="6.6" x2="19.1" y2="4.9"></line></svg>';
    const SVG_MOON = '<svg class="aero-svg-icon aero-svg-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path><path d="M17.5 4.5v2M16.5 5.5h2"></path></svg>';
    const SVG_SAVE = '<svg class="aero-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg>';
    const SVG_PAUSE = '<svg class="aero-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>';
    const SVG_PLAY = '<svg class="aero-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>';

    // =========================================================================
    // 2. 全局规则配置安全桥接（兼容 index.html 向导/联机/读档全局变量）
    // =========================================================================
    let localTakeoffOption = '5,6';
    let localRoundCycleLimit = 4;
    let localDayTrigger = 1;
    let localNightTrigger = 1;
    let hasRestoredSaveRules = false;

    function getEffectiveTakeoff() {
      if (isAeroMultiplayer || hasRestoredSaveRules) return localTakeoffOption;
      if (typeof global.getTakeoffOptionValue === 'function') {
        const v = global.getTakeoffOptionValue();
        if (v) return v;
      }
      if (typeof global.takeoffOption === 'string') return global.takeoffOption;
      return localTakeoffOption;
    }

    function getEffectiveRoundLimit() {
      if (isAeroMultiplayer || hasRestoredSaveRules) return localRoundCycleLimit;
      const sel = document.getElementById('sel-round-cycle');
      if (sel && sel.value) {
        const parsed = parseInt(sel.value, 10);
        if (parsed > 0) return parsed;
      }
      if (typeof global.roundCycleLimit === 'number' && global.roundCycleLimit > 0) {
        return global.roundCycleLimit;
      }
      return localRoundCycleLimit;
    }

    function getEffectiveDayTrigger() {
      if (isAeroMultiplayer || hasRestoredSaveRules) return localDayTrigger;
      const el = document.querySelector('.lbl-day-trigger');
      if (el && el.innerText) {
        const v = parseInt(el.innerText, 10);
        if (!isNaN(v) && v >= 1 && v <= 6) return v;
      }
      if (typeof global.currentDayTrigger !== 'undefined') return parseInt(global.currentDayTrigger, 10) || 1;
      return localDayTrigger;
    }

    function getEffectiveNightTrigger() {
      if (isAeroMultiplayer || hasRestoredSaveRules) return localNightTrigger;
      const el = document.querySelector('.lbl-night-trigger');
      if (el && el.innerText) {
        const v = parseInt(el.innerText, 10);
        if (!isNaN(v) && v >= 1 && v <= 6) return v;
      }
      if (typeof global.currentNightTrigger !== 'undefined') return parseInt(global.currentNightTrigger, 10) || 1;
      return localNightTrigger;
    }

    function safePlaySound(name) {
      if (typeof global.playSound === 'function') {
        try { global.playSound(name); } catch (e) {}
      }
    }

    function safeEscapeHtml(str) {
      if (typeof global.escapeHtml === 'function') return global.escapeHtml(str);
      return String(str == null ? '' : str)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    // =========================================================================
    // 3. 棋盘「去塑料纸板」高级珐琅水晶贴图绘制（完全保持原 52 格布局与坐标）
    // =========================================================================
    function generateBoardCanvasTexture() {
      const size = 2048;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      const u = size / 17;

      // 透明底板：下方透出纯 GPU 昼夜双态星湖/碧波 Shader 底板
      ctx.clearRect(0, 0, size, size);

      // 精致暗金星纹双边框
      ctx.strokeStyle = 'rgba(232, 198, 120, 0.56)';
      ctx.lineWidth = 5;
      ctx.strokeRect(14, 14, size - 28, size - 28);
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.24)';
      ctx.lineWidth = 2;
      ctx.strokeRect(26, 26, size - 52, size - 52);

      // 创建浓郁宝石珐琅线性渐变填充 + 精致暗金细描边 + 轻微玻璃内高光
      function makeEnamelFill(colorKey, x, y, w, h) {
        const pal = COLOR_MAP[colorKey];
        const grad = ctx.createLinearGradient(x, y, x + w, y + h);
        grad.addColorStop(0, pal.enamelHi);
        grad.addColorStop(0.50, pal.main);
        grad.addColorStop(1, pal.enamelLo);
        return grad;
      }

      function drawEnamelRect(gx, gy, gw, gh, colorKey) {
        const x = gx * u, y = gy * u, w = gw * u, h = gh * u;
        const pad = 2.2;
        ctx.save();
        ctx.fillStyle = makeEnamelFill(colorKey, x, y, w, h);
        ctx.fillRect(x + pad, y + pad, w - pad * 2, h - pad * 2);

        // 温润石质微高光内框（克制通透，不发白）
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
        ctx.lineWidth = 1.8;
        ctx.strokeRect(x + pad + 2.6, y + pad + 2.6, w - pad * 2 - 5.2, h - pad * 2 - 5.2);

        // 暗墨金底层轮廓 + 精致暗金细线分隔（兼顾清晰边界与 2.0 高级质感）
        ctx.strokeStyle = 'rgba(20, 16, 12, 0.48)';
        ctx.lineWidth = 4.0;
        ctx.strokeRect(x + pad, y + pad, w - pad * 2, h - pad * 2);
        ctx.strokeStyle = 'rgba(232, 194, 110, 0.84)';
        ctx.lineWidth = 2.2;
        ctx.strokeRect(x + pad, y + pad, w - pad * 2, h - pad * 2);
        ctx.restore();
      }

      function drawEnamelPoly(pts, colorKey) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        pts.forEach(p => {
          minX = Math.min(minX, p[0] * u);
          minY = Math.min(minY, p[1] * u);
          maxX = Math.max(maxX, p[0] * u);
          maxY = Math.max(maxY, p[1] * u);
        });
        ctx.save();
        ctx.beginPath();
        pts.forEach((p, idx) => {
          if (idx === 0) ctx.moveTo(p[0] * u, p[1] * u);
          else ctx.lineTo(p[0] * u, p[1] * u);
        });
        ctx.closePath();
        ctx.fillStyle = makeEnamelFill(colorKey, minX, minY, maxX - minX, maxY - minY);
        ctx.fill();

        // 内部微发光高光边
        ctx.save();
        ctx.clip();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.20)';
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.restore();

        // 暗墨金底框 + 精致暗金细线外框
        ctx.strokeStyle = 'rgba(20, 16, 12, 0.50)';
        ctx.lineWidth = 4.2;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(232, 194, 110, 0.86)';
        ctx.lineWidth = 2.4;
        ctx.stroke();
        ctx.restore();
      }

      function drawPearlStepPad(gx, gy, r = 0.34, tintHex = 'rgba(248, 250, 252, 0.94)') {
        const cx = gx * u, cy = gy * u, rad = r * u;
        ctx.save();
        const g = ctx.createRadialGradient(cx - rad * 0.25, cy - rad * 0.25, rad * 0.1, cx, cy, rad);
        g.addColorStop(0, '#FFFFFF');
        g.addColorStop(0.7, tintHex);
        g.addColorStop(1, '#CBD5E1');
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.fillStyle = g;
        ctx.fill();

        ctx.strokeStyle = 'rgba(212, 175, 92, 0.85)';
        ctx.lineWidth = 2.6;
        ctx.stroke();
        ctx.restore();
      }

      function drawArrowGlyph(gx, gy, dir, colorKey, scale = 0.32) {
        const pal = COLOR_MAP[colorKey];
        ctx.save();
        ctx.translate(gx * u, gy * u);
        let rot = 0;
        if (dir === 'down') rot = Math.PI / 2;
        else if (dir === 'left') rot = Math.PI;
        else if (dir === 'up') rot = -Math.PI / 2;
        ctx.rotate(rot);

        const s = scale * u;
        ctx.beginPath();
        ctx.moveTo(-s * 0.88, -s * 0.28);
        ctx.lineTo(s * 0.12, -s * 0.28);
        ctx.lineTo(s * 0.12, -s * 0.68);
        ctx.lineTo(s * 0.92, 0);
        ctx.lineTo(s * 0.12, s * 0.68);
        ctx.lineTo(s * 0.12, s * 0.28);
        ctx.lineTo(-s * 0.88, s * 0.28);
        ctx.closePath();

        const g = ctx.createLinearGradient(-s, 0, s, 0);
        g.addColorStop(0, pal.main);
        g.addColorStop(0.55, pal.enamelHi);
        g.addColorStop(1, pal.rim);
        ctx.fillStyle = g;
        ctx.fill();
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.86)';
        ctx.lineWidth = 3.0;
        ctx.stroke();
        ctx.restore();
      }

      // 1. 绘制 4 个高雅双层同心珐琅停机坪及带方向箭头星位圈
      const cornerBases = [
        { cx: 2, cy: 2, key: 'yellow', faction: FACTIONS_CONFIG.yellow },
        { cx: 15, cy: 2, key: 'purple', faction: FACTIONS_CONFIG.purple },
        { cx: 15, cy: 15, key: 'pink', faction: FACTIONS_CONFIG.pink },
        { cx: 2, cy: 15, key: 'blue', faction: FACTIONS_CONFIG.blue }
      ];
      cornerBases.forEach(b => {
        const pal = COLOR_MAP[b.key];
        const cx = b.cx * u, cy = b.cy * u, R = 1.78 * u;

        ctx.save();
        const baseGrad = ctx.createRadialGradient(cx - R * 0.2, cy - R * 0.2, R * 0.12, cx, cy, R);
        baseGrad.addColorStop(0, pal.enamelHi);
        baseGrad.addColorStop(0.68, pal.main);
        baseGrad.addColorStop(1, pal.enamelLo);
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, Math.PI * 2);
        ctx.fillStyle = baseGrad;
        ctx.fill();

        // 鎏金外缘装饰圈与星刻度
        ctx.strokeStyle = 'rgba(245, 212, 132, 0.88)';
        ctx.lineWidth = 5;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, R * 0.88, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
        ctx.lineWidth = 2;
        ctx.setLineDash([10, 10]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        b.faction.hangars.forEach(pt => {
          // 高对比温润珍珠白机位盘（彻底解决 3P 紫鸦糊在紫停机坪问题！）
          drawPearlStepPad(pt[0], pt[1], 0.44, '#F8FAFC');
          drawArrowGlyph(pt[0], pt[1], b.faction.hangarArrowDir, b.key, 0.26);
        });
      });

      // 2. 绘制外侧 4 个起飞口高亮星箭
      drawArrowGlyph(0.95, 4.15, 'right', 'yellow', 0.36);
      drawArrowGlyph(12.85, 0.95, 'down', 'purple', 0.36);
      drawArrowGlyph(16.05, 12.85, 'left', 'pink', 0.36);
      drawArrowGlyph(4.15, 16.05, 'up', 'blue', 0.36);

      // 3. 绘制十字直线格与直角三角格 (精确保持原 0..51 网格几何)
      drawEnamelPoly([[4, 2], [6, 0], [6, 2]], TILE_CYCLE[0]);          // 0
      drawEnamelPoly([[11, 0], [13, 2], [11, 2]], TILE_CYCLE[6 % 4]);   // 6
      drawEnamelPoly([[15, 4], [17, 6], [15, 6]], TILE_CYCLE[13 % 4]);  // 13
      drawEnamelPoly([[15, 11], [17, 11], [15, 13]], TILE_CYCLE[19 % 4]);// 19
      drawEnamelPoly([[11, 15], [13, 15], [11, 17]], TILE_CYCLE[26 % 4]);// 26
      drawEnamelPoly([[4, 15], [6, 15], [6, 17]], TILE_CYCLE[32 % 4]);  // 32
      drawEnamelPoly([[0, 11], [2, 11], [2, 13]], TILE_CYCLE[39 % 4]);  // 39
      drawEnamelPoly([[0, 6], [2, 4], [2, 6]], TILE_CYCLE[45 % 4]);     // 45

      for (let i = 0; i < 5; i++) drawEnamelRect(6 + i, 0, 1, 2, TILE_CYCLE[(1 + i) % 4]);
      drawEnamelRect(11, 2, 2, 1, TILE_CYCLE[7 % 4]);
      drawEnamelRect(11, 3, 2, 1, TILE_CYCLE[8 % 4]);
      drawEnamelPoly([[11, 4], [13, 4], [11, 6]], TILE_CYCLE[9 % 4]);
      drawEnamelPoly([[13, 4], [13, 6], [11, 6]], TILE_CYCLE[10 % 4]);
      drawEnamelRect(13, 4, 1, 2, TILE_CYCLE[11 % 4]);
      drawEnamelRect(14, 4, 1, 2, TILE_CYCLE[12 % 4]);
      for (let i = 0; i < 5; i++) drawEnamelRect(15, 6 + i, 2, 1, TILE_CYCLE[(14 + i) % 4]);
      drawEnamelRect(14, 11, 1, 2, TILE_CYCLE[20 % 4]);
      drawEnamelRect(13, 11, 1, 2, TILE_CYCLE[21 % 4]);
      drawEnamelPoly([[11, 11], [13, 11], [13, 13]], TILE_CYCLE[22 % 4]);
      drawEnamelPoly([[11, 11], [13, 13], [11, 13]], TILE_CYCLE[23 % 4]);
      drawEnamelRect(11, 13, 2, 1, TILE_CYCLE[24 % 4]);
      drawEnamelRect(11, 14, 2, 1, TILE_CYCLE[25 % 4]);
      for (let i = 0; i < 5; i++) drawEnamelRect(10 - i, 15, 1, 2, TILE_CYCLE[(27 + i) % 4]);
      drawEnamelRect(4, 14, 2, 1, TILE_CYCLE[33 % 4]);
      drawEnamelRect(4, 13, 2, 1, TILE_CYCLE[34 % 4]);
      drawEnamelPoly([[6, 11], [6, 13], [4, 13]], TILE_CYCLE[35 % 4]);
      drawEnamelPoly([[4, 11], [6, 11], [4, 13]], TILE_CYCLE[36 % 4]);
      drawEnamelRect(3, 11, 1, 2, TILE_CYCLE[37 % 4]);
      drawEnamelRect(2, 11, 1, 2, TILE_CYCLE[38 % 4]);
      for (let i = 0; i < 5; i++) drawEnamelRect(0, 10 - i, 2, 1, TILE_CYCLE[(40 + i) % 4]);
      drawEnamelRect(2, 4, 1, 2, TILE_CYCLE[46 % 4]);
      drawEnamelRect(3, 4, 1, 2, TILE_CYCLE[47 % 4]);
      drawEnamelPoly([[4, 4], [6, 6], [4, 6]], TILE_CYCLE[48 % 4]);
      drawEnamelPoly([[4, 4], [6, 4], [6, 6]], TILE_CYCLE[49 % 4]);
      drawEnamelRect(4, 3, 2, 1, TILE_CYCLE[50 % 4]);
      drawEnamelRect(4, 2, 2, 1, TILE_CYCLE[51 % 4]);

      // 4. 在外圈全部 52 格绘制柔和珍珠缎面踏步点（上方再叠 3D 鎏金微凸圆环）
      TRACK_GRID_COORDS.forEach(pt => drawPearlStepPad(pt[0], pt[1], 0.31, '#F1F5F9'));

      // 5. 中央十字 4 条终极冲刺航道 + 展翼终点大箭头
      for (let r = 0; r < 5; r++) drawEnamelRect(8, 2 + r * 0.97, 1, 0.97, 'pink');
      drawEnamelPoly([[8, 6.85], [9, 6.85], [9.88, 6.85], [8.5, 8.28], [7.12, 6.85]], 'pink');
      FACTIONS_CONFIG.pink.runway.forEach(pt => drawPearlStepPad(pt[0], pt[1], 0.30, '#FFF1F2'));

      for (let r = 0; r < 5; r++) drawEnamelRect(14.03 - r * 0.97, 8, 0.97, 1, 'blue');
      drawEnamelPoly([[10.15, 8], [10.15, 9], [10.15, 9.88], [8.72, 8.5], [10.15, 7.12]], 'blue');
      FACTIONS_CONFIG.blue.runway.forEach(pt => drawPearlStepPad(pt[0], pt[1], 0.30, '#F0F9FF'));

      for (let r = 0; r < 5; r++) drawEnamelRect(8, 14.03 - r * 0.97, 1, 0.97, 'yellow');
      drawEnamelPoly([[9, 10.15], [8, 10.15], [7.12, 10.15], [8.5, 8.72], [9.88, 10.15]], 'yellow');
      FACTIONS_CONFIG.yellow.runway.forEach(pt => drawPearlStepPad(pt[0], pt[1], 0.30, '#FEFCE8'));

      for (let r = 0; r < 5; r++) drawEnamelRect(2 + r * 0.97, 8, 0.97, 1, 'purple');
      drawEnamelPoly([[6.85, 9], [6.85, 8], [6.85, 7.12], [8.28, 8.5], [6.85, 9.88]], 'purple');
      FACTIONS_CONFIG.purple.runway.forEach(pt => drawPearlStepPad(pt[0], pt[1], 0.30, '#FAF5FF'));

      // 6. 绘制 4 条内侧星轨快捷飞跃航线（浓郁阵营色流光虚线 + 精致鲜亮星箭）
      function drawShortcutTrack(x1, y1, x2, y2, dir, colorKey, arrowCoords) {
        const pal = COLOR_MAP[colorKey];
        ctx.save();
        ctx.setLineDash([14, 10]);
        ctx.strokeStyle = pal.enamelHi;
        ctx.lineWidth = 5.0;
        ctx.shadowColor = pal.rim;
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.moveTo(x1 * u, y1 * u);
        ctx.lineTo(x2 * u, y2 * u);
        ctx.stroke();
        ctx.restore();
        arrowCoords.forEach(pt => drawArrowGlyph(pt[0], pt[1], dir, colorKey, 0.27));
      }

      drawShortcutTrack(6.1, 5.0, 10.9, 5.0, 'right', 'yellow', [[6.7, 5.0], [7.5, 5.0], [9.5, 5.0], [10.3, 5.0]]);
      drawShortcutTrack(12.0, 6.1, 12.0, 10.9, 'down', 'purple', [[12.0, 6.7], [12.0, 7.5], [12.0, 9.5], [12.0, 10.3]]);
      drawShortcutTrack(10.9, 12.0, 6.1, 12.0, 'left', 'pink', [[10.3, 12.0], [9.5, 12.0], [7.5, 12.0], [6.7, 12.0]]);
      drawShortcutTrack(5.0, 10.9, 5.0, 6.1, 'up', 'blue', [[5.0, 10.3], [5.0, 9.5], [5.0, 7.5], [5.0, 6.7]]);

      const tex = new THREE.CanvasTexture(canvas);
      tex.anisotropy = 8;
      if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
      if (global.markSharedAsset) global.markSharedAsset(tex);
      return tex;
    }

    // =========================================================================
    // 4. 纯 GPU ShaderMaterial 昼夜双态棋盘底板（0 CPU 重绘，告别 120MB/s 上传）
    // =========================================================================
    function createDayNightBackdropMaterial() {
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uDayMix: { value: 1.0 } // 1.0 = 白昼晴蓝碧波云海；0.0 = 极夜深邃星云流星
        },
        vertexShader: [
          'varying vec2 vUv;',
          'void main() {',
          '  vUv = uv;',
          '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
          '}'
        ].join('\n'),
        fragmentShader: [
          'precision highp float;',
          'varying vec2 vUv;',
          'uniform float uTime;',
          'uniform float uDayMix;',
          '',
          'float hash21(vec2 p) {',
          '  p = fract(p * vec2(234.34, 435.345));',
          '  p += dot(p, p + 34.23);',
          '  return fract(p.x * p.y);',
          '}',
          '',
          'float vnoise(vec2 p) {',
          '  vec2 i = floor(p);',
          '  vec2 f = fract(p);',
          '  f = f * f * (3.0 - 2.0 * f);',
          '  float a = hash21(i);',
          '  float b = hash21(i + vec2(1.0, 0.0));',
          '  float c = hash21(i + vec2(0.0, 1.0));',
          '  float d = hash21(i + vec2(1.0, 1.0));',
          '  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);',
          '}',
          '',
          'float fbm(vec2 p) {',
          '  float v = 0.0;',
          '  float a = 0.5;',
          '  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);',
          '  for (int i = 0; i < 4; i++) {',
          '    v += a * vnoise(p);',
          '    p = rot * p * 2.05;',
          '    a *= 0.5;',
          '  }',
          '  return v;',
          '}',
          '',
          'void main() {',
          '  vec2 uv = vUv;',
          '  vec2 centered = uv - 0.5;',
          '  float dist = length(centered);',
          '',
          '  // ---- 极夜星云与闪烁繁星 + 定时流星 ----',
          '  vec3 nightBase = mix(vec3(0.075, 0.125, 0.30), vec3(0.024, 0.042, 0.125), smoothstep(0.05, 0.72, dist));',
          '  float neb1 = fbm(uv * 3.4 + vec2(uTime * 0.025, -uTime * 0.018));',
          '  float neb2 = fbm(uv * 5.2 - vec2(uTime * 0.016, uTime * 0.022));',
          '  nightBase += vec3(0.11, 0.24, 0.44) * smoothstep(0.42, 0.85, neb1) * 0.45;',
          '  nightBase += vec3(0.26, 0.12, 0.42) * smoothstep(0.46, 0.88, neb2) * 0.40;',
          '',
          '  // 多层程序化星辰闪烁',
          '  vec2 grid1 = uv * 26.0;',
          '  vec2 id1 = floor(grid1);',
          '  vec2 gv1 = fract(grid1) - 0.5;',
          '  float r1 = hash21(id1);',
          '  if (r1 > 0.72) {',
          '    vec2 offs = vec2(hash21(id1 + 11.7) - 0.5, hash21(id1 + 29.3) - 0.5) * 0.62;',
          '    float dStar = length(gv1 - offs);',
          '    float tw = 0.45 + 0.55 * sin(uTime * (2.2 + r1 * 3.0) + r1 * 31.4);',
          '    float starGlow = smoothstep(0.16, 0.01, dStar) * tw;',
          '    vec3 sCol = mix(vec3(0.76, 0.90, 1.0), vec3(1.0, 0.93, 0.68), fract(r1 * 17.3));',
          '    nightBase += sCol * starGlow * 1.15;',
          '  }',
          '',
          '  // GPU 定时流星轨迹（每 5.5 秒划过一道）',
          '  float cycle = mod(uTime * 0.22, 1.0);',
          '  if (cycle < 0.24) {',
          '    float mp = cycle / 0.24;',
          '    vec2 head = vec2(0.15 + mp * 0.72, 0.84 - mp * 0.52);',
          '    vec2 dir = normalize(vec2(0.72, -0.52));',
          '    vec2 rel = uv - head;',
          '    float along = dot(rel, -dir);',
          '    float perp = abs(dot(rel, vec2(-dir.y, dir.x)));',
          '    float tail = smoothstep(0.18, 0.0, along) * step(0.0, along);',
          '    float core = smoothstep(0.006, 0.0005, perp) * tail * sin(mp * 3.14159);',
          '    nightBase += vec3(0.88, 0.96, 1.0) * core * 1.25;',
          '  }',
          '',
          '  // ---- 白昼晴蓝碧波与云海微光 ----',
          '  vec3 dayBase = mix(vec3(0.24, 0.56, 0.76), vec3(0.12, 0.34, 0.55), smoothstep(0.04, 0.74, dist));',
          '  float wave1 = fbm(uv * 4.5 + vec2(uTime * 0.04, uTime * 0.025));',
          '  float wave2 = fbm(uv * 8.5 - vec2(uTime * 0.03, -uTime * 0.045));',
          '  float caustic = smoothstep(0.54, 0.78, wave1 * 0.6 + wave2 * 0.4);',
          '  dayBase += vec3(0.36, 0.62, 0.76) * caustic * 0.42;',
          '  dayBase += vec3(1.0, 0.95, 0.80) * smoothstep(0.68, 0.92, wave2) * 0.18;',
          '  // 中央柔暖日光湖心微芒',
          '  dayBase += vec3(0.24, 0.34, 0.38) * smoothstep(0.55, 0.0, dist) * 0.36;',
          '',
          '  // 微弱星盘同心几何暗金刻度（昼夜共用的精致仪式感）',
          '  float ring1 = smoothstep(0.004, 0.0008, abs(dist - 0.24));',
          '  float ring2 = smoothstep(0.003, 0.0008, abs(dist - 0.38));',
          '  vec3 col = mix(nightBase, dayBase, uDayMix);',
          '  col += vec3(0.95, 0.82, 0.48) * (ring1 * 0.14 + ring2 * 0.09);',
          '',
          '  gl_FragColor = vec4(col, 1.0);',
          '}'
        ].join('\n')
      });
      if (global.markSharedAsset) global.markSharedAsset(mat);
      return mat;
    }

    // =========================================================================
    // 5. 棋盘轻量 3D 立体装饰组件（外围倒角边框 + 76 鎏金圆环 + 停机坪圆台 + 中央星冠）
    // =========================================================================
    function buildProceduralBoardFrame() {
      const grp = new THREE.Group();
      const half = BOARD_WORLD_SIZE * 0.5;
      const outer = half + 0.54;
      const inner = half - 0.02;

      // 外围暗金倒角立体画框底座（ExtrudeGeometry bevel）
      const frameShape = new THREE.Shape();
      frameShape.moveTo(-outer, -outer);
      frameShape.lineTo(outer, -outer);
      frameShape.lineTo(outer, outer);
      frameShape.lineTo(-outer, outer);
      frameShape.closePath();

      const hole = new THREE.Path();
      hole.moveTo(-inner, -inner);
      hole.lineTo(-inner, inner);
      hole.lineTo(inner, inner);
      hole.lineTo(inner, -inner);
      hole.closePath();
      frameShape.holes.push(hole);

      const frameGeo = new THREE.ExtrudeGeometry(frameShape, {
        depth: 0.36,
        bevelEnabled: true,
        bevelThickness: 0.08,
        bevelSize: 0.09,
        bevelSegments: 3
      });
      frameGeo.rotateX(Math.PI / 2);

      const frameMat = new THREE.MeshStandardMaterial({
        color: 0x1B253E,
        roughness: 0.45,
        metalness: 0.42,
        envMapIntensity: 0.85
      });
      const frameMesh = new THREE.Mesh(frameGeo, frameMat);
      frameMesh.position.y = 0.02;
      frameMesh.castShadow = true;
      frameMesh.receiveShadow = true;
      grp.add(frameMesh);

      // 内沿一圈醇厚暗香槟鎏金亮条
      const goldMat = new THREE.MeshStandardMaterial({
        color: 0xC89535,
        emissive: 0x3D2504,
        emissiveIntensity: 0.24,
        roughness: 0.34,
        metalness: 0.72,
        envMapIntensity: 0.92
      });
      const stripLen = BOARD_WORLD_SIZE + 0.16;
      const stripGeoX = new THREE.BoxGeometry(stripLen, 0.055, 0.075);
      const stripGeoZ = new THREE.BoxGeometry(0.075, 0.055, stripLen);
      [
        [stripGeoX, 0, 0.065, -half - 0.04],
        [stripGeoX, 0, 0.065, half + 0.04],
        [stripGeoZ, -half - 0.04, 0.065, 0],
        [stripGeoZ, half + 0.04, 0.065, 0]
      ].forEach(([geo, x, y, z]) => {
        const m = new THREE.Mesh(geo, goldMat);
        m.position.set(x, y, z);
        grp.add(m);
      });

      // 四角精雕暗金星冠铆钉
      const cornerGeo = new THREE.OctahedronGeometry(0.20, 0);
      const corners = [[-outer + 0.24, -outer + 0.24], [outer - 0.24, -outer + 0.24], [outer - 0.24, outer - 0.24], [-outer + 0.24, outer - 0.24]];
      corners.forEach(([cx, cz]) => {
        const gem = new THREE.Mesh(cornerGeo, goldMat);
        gem.position.set(cx, 0.12, cz);
        gem.scale.set(1.0, 0.58, 1.0);
        gem.rotation.y = Math.PI / 4;
        grp.add(gem);
      });

      return grp;
    }

    function buildInstancedStepRings() {
      // 52 格环道 + 4×6 冲刺道 = 76 枚 3D 鎏金微凸圆环，仅 1 DrawCall！
      const allPts = [];
      TRACK_GRID_COORDS.forEach(pt => allPts.push({ pt, scale: 1.0 }));
      BASE_PLAYERS.forEach(c => {
        FACTIONS_CONFIG[c].runway.forEach(pt => allPts.push({ pt, scale: 0.94 }));
      });

      const ringGeo = new THREE.TorusGeometry(0.285, 0.022, 8, 24);
      ringGeo.rotateX(Math.PI / 2);
      const ringMat = new THREE.MeshStandardMaterial({
        color: 0xCF9C36,
        emissive: 0x452904,
        emissiveIntensity: 0.22,
        roughness: 0.34,
        metalness: 0.72,
        envMapIntensity: 0.90
      });

      const inst = new THREE.InstancedMesh(ringGeo, ringMat, allPts.length);
      const dummy = new THREE.Object3D();
      allPts.forEach((item, i) => {
        const w = gridToWorld(item.pt[0], item.pt[1]);
        dummy.position.set(w.x, 0.018, w.z);
        dummy.scale.set(item.scale, 0.65, item.scale);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.receiveShadow = true;
      if (global.markSharedAsset) global.markSharedAsset(inst);
      return inst;
    }

    function buildCornerHangarPodiums() {
      const grp = new THREE.Group();
      const bases = [
        { cx: 2, cy: 2, key: 'yellow' },
        { cx: 15, cy: 2, key: 'purple' },
        { cx: 15, cy: 15, key: 'pink' },
        { cx: 2, cy: 15, key: 'blue' }
      ];
      const radiusWorld = (1.78 / 17) * BOARD_WORLD_SIZE;
      const goldRimMat = new THREE.MeshStandardMaterial({
        color: 0xCFA03A,
        emissive: 0x402604,
        emissiveIntensity: 0.22,
        roughness: 0.32,
        metalness: 0.74,
        envMapIntensity: 0.95
      });

      bases.forEach(b => {
        const w = gridToWorld(b.cx, b.cy);
        const pal = COLOR_MAP[b.key];

        // 外缘立体鎏金圆环
        const outerRing = new THREE.Mesh(
          new THREE.TorusGeometry(radiusWorld + 0.04, 0.048, 10, 44),
          goldRimMat
        );
        outerRing.rotation.x = Math.PI / 2;
        outerRing.position.set(w.x, 0.042, w.z);
        outerRing.receiveShadow = true;
        grp.add(outerRing);

        // 内圈柔和阵营发光能量环
        const glowRing = new THREE.Mesh(
          new THREE.RingGeometry(radiusWorld - 0.14, radiusWorld - 0.04, 44),
          new THREE.MeshBasicMaterial({
            color: pal.glowHex,
            transparent: true,
            opacity: 0.42,
            side: THREE.DoubleSide
          })
        );
        glowRing.rotation.x = -Math.PI / 2;
        glowRing.position.set(w.x, 0.022, w.z);
        grp.add(glowRing);
      });

      return grp;
    }

    function buildProceduralCenterCrown() {
      const grp = new THREE.Group();

      // 底座尊贵暗香槟金圆盘 + 星蓝通透棱晶
      const goldMat = new THREE.MeshStandardMaterial({
        color: 0xDBA434,
        roughness: 0.28,
        metalness: 0.76,
        emissive: 0x523104,
        emissiveIntensity: 0.32,
        envMapIntensity: 1.05
      });
      const crystalMat = new THREE.MeshStandardMaterial({
        color: 0x7DD3FC,
        roughness: 0.14,
        metalness: 0.22,
        emissive: 0x0EA5E9,
        emissiveIntensity: 0.62,
        transparent: true,
        opacity: 0.92,
        envMapIntensity: 1.25
      });

      const baseDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.50, 0.10, 24), goldMat);
      baseDisc.position.y = 0.06;
      baseDisc.castShadow = true;
      grp.add(baseDisc);

      // 星冠 8 枚放射王冠尖瓣
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        const spire = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.34, 4), goldMat);
        spire.position.set(Math.cos(ang) * 0.27, 0.27, Math.sin(ang) * 0.27);
        spire.rotation.z = -Math.cos(ang) * 0.26;
        spire.rotation.x = Math.sin(ang) * 0.26;
        spire.castShadow = true;
        grp.add(spire);
      }

      // 冠身光环
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.032, 10, 28), goldMat);
      band.rotation.x = Math.PI / 2;
      band.position.y = 0.17;
      grp.add(band);

      // 中央悬浮星光八面棱晶
      const coreCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), crystalMat);
      coreCrystal.position.y = 0.44;
      coreCrystal.scale.set(0.95, 1.38, 0.95);
      coreCrystal.name = 'aeroCrownCrystal';
      grp.add(coreCrystal);

      return grp;
    }

    // =========================================================================
    // 6. 精修版高对比 3D 灵禽棋子工厂（共享底座资源 + 2面接触柔影 + 12面隐形射线代理）
    // =========================================================================
    const pedestalSharedAssets = {
      discGeo: null,
      rimGeo: null,
      haloGeo: null,
      baseBottomMat: null,
      byColor: {}
    };
    let sharedContactShadowGeo = null;
    let sharedContactShadowMat = null;
    let sharedHitProxyGeo = null;
    let sharedHitProxyMat = null;

    function getSharedContactShadowResources() {
      if (!sharedContactShadowGeo) {
        sharedContactShadowGeo = new THREE.PlaneGeometry(1.18, 1.18);
        if (global.markSharedAsset) global.markSharedAsset(sharedContactShadowGeo);
      }
      if (!sharedContactShadowMat) {
        const c = document.createElement('canvas');
        c.width = 128;
        c.height = 128;
        const g = c.getContext('2d');
        const grad = g.createRadialGradient(64, 64, 6, 64, 64, 62);
        grad.addColorStop(0.0, 'rgba(6, 12, 28, 0.56)');
        grad.addColorStop(0.42, 'rgba(8, 15, 34, 0.34)');
        grad.addColorStop(0.74, 'rgba(10, 18, 38, 0.12)');
        grad.addColorStop(1.0, 'rgba(10, 18, 38, 0.0)');
        g.fillStyle = grad;
        g.fillRect(0, 0, 128, 128);
        const tex = new THREE.CanvasTexture(c);
        if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
        if (global.markSharedAsset) global.markSharedAsset(tex);
        sharedContactShadowMat = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          depthWrite: false,
          opacity: 0.90
        });
        if (global.markSharedAsset) global.markSharedAsset(sharedContactShadowMat);
      }
      return { geo: sharedContactShadowGeo, mat: sharedContactShadowMat };
    }

    function createPieceContactShadow() {
      const { geo, mat } = getSharedContactShadowResources();
      const shadowMesh = new THREE.Mesh(geo, mat);
      shadowMesh.rotation.x = -Math.PI / 2;
      shadowMesh.position.y = 0.012;
      shadowMesh.castShadow = false;
      shadowMesh.receiveShadow = false;
      shadowMesh.renderOrder = 1;
      return shadowMesh;
    }

    function getSharedHitProxyResources() {
      if (!sharedHitProxyGeo) {
        // 仅 12 个三角面的轻量碰撞盒，完整覆盖底座与高模鸟身（俯视/斜视均可精准拾取）
        sharedHitProxyGeo = new THREE.BoxGeometry(0.92, 1.36, 0.92);
        if (global.markSharedAsset) global.markSharedAsset(sharedHitProxyGeo);
      }
      if (!sharedHitProxyMat) {
        // visible: false 让 WebGLRenderer 零 DrawCall 跳过渲染，同时 Raycaster 对 mesh.visible=true 100% 命中
        sharedHitProxyMat = new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: 0,
          depthWrite: false,
          colorWrite: false,
          visible: false
        });
        if (global.markSharedAsset) global.markSharedAsset(sharedHitProxyMat);
      }
      return { geo: sharedHitProxyGeo, mat: sharedHitProxyMat };
    }

    function getSharedPedestalColorAssets(colorKey) {
      if (!pedestalSharedAssets.discGeo) {
        pedestalSharedAssets.discGeo = new THREE.CylinderGeometry(0.40, 0.44, 0.15, 32);
        pedestalSharedAssets.rimGeo = new THREE.TorusGeometry(0.415, 0.026, 10, 32);
        pedestalSharedAssets.haloGeo = new THREE.RingGeometry(0.42, 0.50, 28);
        pedestalSharedAssets.baseBottomMat = new THREE.MeshStandardMaterial({ color: 0x0F172A, roughness: 0.6 });
        if (global.markSharedAsset) {
          global.markSharedAsset(pedestalSharedAssets.discGeo);
          global.markSharedAsset(pedestalSharedAssets.rimGeo);
          global.markSharedAsset(pedestalSharedAssets.haloGeo);
          global.markSharedAsset(pedestalSharedAssets.baseBottomMat);
        }
      }
      if (!pedestalSharedAssets.byColor[colorKey]) {
        const palette = COLOR_MAP[colorKey];
        const baseTopTex = createPedestalTexture(colorKey);
        const baseSideMat = new THREE.MeshStandardMaterial({
          color: palette.dark,
          roughness: 0.28,
          metalness: 0.42,
          envMapIntensity: 1.4
        });
        const baseTopMat = new THREE.MeshStandardMaterial({
          map: baseTopTex,
          roughness: 0.24,
          metalness: 0.12,
          envMapIntensity: 1.25
        });
        const rimMat = new THREE.MeshStandardMaterial({
          color: 0xFFF7D6,
          emissive: palette.glowHex,
          emissiveIntensity: 0.32,
          roughness: 0.18,
          metalness: 0.78,
          envMapIntensity: 1.65
        });
        const haloMat = new THREE.MeshBasicMaterial({
          color: colorKey === 'purple' ? 0xF3E8FF : palette.glowHex,
          transparent: true,
          opacity: colorKey === 'purple' ? 0.62 : 0.44,
          side: THREE.DoubleSide
        });
        if (global.markSharedAsset) {
          global.markSharedAsset(baseTopTex);
          global.markSharedAsset(baseSideMat);
          global.markSharedAsset(baseTopMat);
          global.markSharedAsset(rimMat);
          global.markSharedAsset(haloMat);
        }
        pedestalSharedAssets.byColor[colorKey] = {
          discMats: [baseSideMat, baseTopMat, pedestalSharedAssets.baseBottomMat],
          rimMat,
          haloMat
        };
      }
      return pedestalSharedAssets.byColor[colorKey];
    }

    function createPedestalTexture(colorKey) {
      const pal = COLOR_MAP[colorKey];
      const c = document.createElement('canvas');
      c.width = 256; c.height = 256;
      const g = c.getContext('2d');
      const grad = g.createRadialGradient(128, 128, 16, 128, 128, 126);
      grad.addColorStop(0, '#FFFFFF');
      grad.addColorStop(0.55, pal.light);
      grad.addColorStop(1, pal.main);
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 256);

      g.translate(128, 128);
      for (let i = 0; i < 12; i++) {
        if (i % 2 === 0) {
          g.beginPath();
          g.moveTo(0, 0);
          g.arc(0, 0, 128, (i * Math.PI) / 6, ((i + 1) * Math.PI) / 6);
          g.closePath();
          g.fillStyle = 'rgba(255, 255, 255, 0.24)';
          g.fill();
        }
      }
      const tex = new THREE.CanvasTexture(c);
      if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
      return tex;
    }

    function createProceduralBirdAvatar(colorKey) {
      const avatar = new THREE.Group();

      // 双爪
      const footColor = colorKey === 'blue' ? 0xB45309 : (colorKey === 'yellow' ? 0x4A3531 : (colorKey === 'purple' ? 0xD8B4FE : 0x831843));
      const footMat = new THREE.MeshStandardMaterial({ color: footColor, roughness: 0.45, metalness: 0.12 });
      [-0.1, 0.1].forEach(fx => {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.09, 10), footMat);
        leg.position.set(fx, 0.19, 0.04);
        avatar.add(leg);
        for (let t = -1; t <= 1; t++) {
          const toe = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 10), footMat);
          toe.scale.set(0.85, 0.65, 1.75);
          toe.rotation.y = -t * 0.35;
          toe.position.set(fx + t * 0.028, 0.162, 0.11);
          avatar.add(toe);
        }
      });

      const bodyGroup = new THREE.Group();
      bodyGroup.position.y = 0.48;
      avatar.add(bodyGroup);

      if (colorKey === 'blue') {
        // 1P 蓝羽夜鸮
        const matBody = new THREE.MeshStandardMaterial({ color: 0x3B82F6, roughness: 0.36, metalness: 0.10, envMapIntensity: 1.2 });
        const matBelly = new THREE.MeshStandardMaterial({ color: 0xF8FAFC, roughness: 0.52 });
        const matWhite = new THREE.MeshStandardMaterial({ color: 0xFFFFFF, roughness: 0.30 });
        const matPupil = new THREE.MeshStandardMaterial({ color: 0x0F172A, roughness: 0.12, metalness: 0.25 });
        const matBeak = new THREE.MeshStandardMaterial({ color: 0xF97316, roughness: 0.30, metalness: 0.15 });
        const matTuft = new THREE.MeshStandardMaterial({ color: 0x1D4ED8, roughness: 0.34, metalness: 0.14 });

        const torso = new THREE.Mesh(new THREE.SphereGeometry(0.35, 24, 24), matBody);
        torso.scale.set(1.04, 0.98, 0.94);
        torso.castShadow = true;
        bodyGroup.add(torso);

        const belly = new THREE.Mesh(new THREE.SphereGeometry(0.24, 20, 20), matBelly);
        belly.position.set(0, -0.09, 0.17);
        belly.scale.set(0.95, 0.9, 0.6);
        bodyGroup.add(belly);

        [-0.13, 0.13].forEach(ex => {
          const mask = new THREE.Mesh(new THREE.SphereGeometry(0.165, 20, 20), matWhite);
          mask.position.set(ex, 0.09, 0.24);
          mask.scale.set(1.0, 1.0, 0.42);
          bodyGroup.add(mask);

          const eye = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 16), matPupil);
          eye.position.set(ex, 0.09, 0.285);
          eye.scale.set(1.0, 1.0, 0.55);
          bodyGroup.add(eye);

          const glint = new THREE.Mesh(new THREE.SphereGeometry(0.034, 10, 10), matWhite);
          glint.position.set(ex - 0.028, 0.125, 0.328);
          bodyGroup.add(glint);
        });

        const beak = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.11, 4), matBeak);
        beak.rotation.x = Math.PI * 0.55;
        beak.position.set(0, 0.04, 0.36);
        bodyGroup.add(beak);

        [-1, 1].forEach(side => {
          const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.26, 10), matTuft);
          tuft.position.set(side * 0.21, 0.33, 0.02);
          tuft.rotation.z = -side * 0.45;
          tuft.rotation.x = -0.35;
          tuft.castShadow = true;
          bodyGroup.add(tuft);

          const wing = new THREE.Mesh(new THREE.SphereGeometry(0.18, 16, 16), matBody);
          wing.position.set(side * 0.32, -0.04, 0.0);
          wing.scale.set(0.45, 1.05, 0.85);
          wing.rotation.z = side * 0.18;
          wing.castShadow = true;
          bodyGroup.add(wing);
        });
      } else if (colorKey === 'yellow') {
        // 2P 晨曦灵雀
        const matWhite = new THREE.MeshStandardMaterial({ color: 0xFFFBEB, roughness: 0.45, envMapIntensity: 1.15 });
        const matCap = new THREE.MeshStandardMaterial({ color: 0x1E293B, roughness: 0.34, metalness: 0.22 });
        const matWing = new THREE.MeshStandardMaterial({ color: 0xF59E0B, roughness: 0.36, metalness: 0.16 });
        const matEyeY = new THREE.MeshStandardMaterial({ color: 0xFACC15, roughness: 0.2, emissive: 0x92400E, emissiveIntensity: 0.25 });
        const matPupil = new THREE.MeshStandardMaterial({ color: 0x0F172A, roughness: 0.12 });
        const matBeak = new THREE.MeshStandardMaterial({ color: 0xD97706, roughness: 0.32 });

        const torso = new THREE.Mesh(new THREE.SphereGeometry(0.32, 24, 24), matWhite);
        torso.scale.set(0.98, 1.04, 1.08);
        torso.castShadow = true;
        bodyGroup.add(torso);

        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.295, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.56), matCap);
        cap.position.set(0, 0.10, -0.02);
        cap.rotation.x = -0.22;
        bodyGroup.add(cap);

        [0.08, -0.02, -0.10].forEach((cy, idx) => {
          const crest = new THREE.Mesh(new THREE.ConeGeometry(0.052, 0.34 - idx * 0.04, 8), idx === 2 ? matWing : matCap);
          crest.position.set(0, 0.23 + cy, -0.27 - idx * 0.03);
          crest.rotation.x = -1.18 - idx * 0.18;
          crest.scale.set(0.65, 1.0, 1.0);
          bodyGroup.add(crest);
        });

        const beak = new THREE.Mesh(new THREE.ConeGeometry(0.078, 0.25, 12), matBeak);
        beak.rotation.x = Math.PI * 0.52;
        beak.position.set(0, 0.06, 0.39);
        bodyGroup.add(beak);

        [-0.145, 0.145].forEach(ex => {
          const eye = new THREE.Mesh(new THREE.SphereGeometry(0.072, 14, 14), matEyeY);
          eye.position.set(ex, 0.125, 0.265);
          bodyGroup.add(eye);
          const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 10), matPupil);
          pupil.position.set(ex, 0.125, 0.322);
          bodyGroup.add(pupil);
          const brow = new THREE.Mesh(new THREE.BoxGeometry(0.125, 0.032, 0.06), matCap);
          brow.position.set(ex, 0.175, 0.29);
          brow.rotation.z = ex < 0 ? -0.24 : 0.24;
          bodyGroup.add(brow);
        });

        [-1, 1].forEach(side => {
          const wing = new THREE.Mesh(new THREE.SphereGeometry(0.195, 16, 16), matWing);
          wing.position.set(side * 0.29, -0.02, -0.04);
          wing.scale.set(0.45, 0.85, 1.18);
          wing.castShadow = true;
          bodyGroup.add(wing);
        });
      } else if (colorKey === 'purple') {
        // 3P 冥夜紫鸦（高对比星银胸羽 + 明亮金喙金眸，在紫色停机坪上清晰耀眼！）
        const matDarkP = new THREE.MeshStandardMaterial({ color: 0x4C1D95, roughness: 0.34, metalness: 0.22, envMapIntensity: 1.45 });
        const matSilverChest = new THREE.MeshStandardMaterial({ color: 0xF3E8FF, roughness: 0.38, metalness: 0.12, emissive: 0x3B0764, emissiveIntensity: 0.18 });
        const matLightP = new THREE.MeshStandardMaterial({ color: 0xA855F7, roughness: 0.32, metalness: 0.20, envMapIntensity: 1.4 });
        const matGoldBeak = new THREE.MeshStandardMaterial({ color: 0xFBBF24, roughness: 0.25, metalness: 0.55, envMapIntensity: 1.6 });
        const matWhite = new THREE.MeshStandardMaterial({ color: 0xFFFFFF, roughness: 0.22, emissive: 0xE9D5FF, emissiveIntensity: 0.35 });
        const matPupil = new THREE.MeshStandardMaterial({ color: 0x1E0B36, roughness: 0.15 });

        const torso = new THREE.Mesh(new THREE.SphereGeometry(0.34, 24, 24), matDarkP);
        torso.scale.set(1.0, 0.96, 1.06);
        torso.castShadow = true;
        bodyGroup.add(torso);

        // 明亮月银胸羽兜（拉开与紫色停机坪的明度反差）
        const chest = new THREE.Mesh(new THREE.SphereGeometry(0.24, 18, 18), matSilverChest);
        chest.position.set(0, -0.08, 0.18);
        chest.scale.set(0.96, 0.88, 0.58);
        bodyGroup.add(chest);

        // 鎏金冠羽刺
        [0.10, -0.02, -0.12].forEach((cy, idx) => {
          const spike = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.25, 8), idx === 0 ? matGoldBeak : matLightP);
          spike.position.set(idx === 1 ? 0.08 : (idx === 2 ? -0.08 : 0), 0.24 + cy, -0.27);
          spike.rotation.x = -1.2;
          bodyGroup.add(spike);
        });

        // 闪亮暗金钩喙
        const upperBeak = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.30, 12), matGoldBeak);
        upperBeak.rotation.x = Math.PI * 0.56;
        upperBeak.position.set(0, 0.06, 0.39);
        bodyGroup.add(upperBeak);

        [-0.145, 0.145].forEach(ex => {
          const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.082, 14, 14), matWhite);
          sclera.position.set(ex, 0.105, 0.255);
          bodyGroup.add(sclera);
          const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 10), matPupil);
          pupil.position.set(ex, 0.10, 0.322);
          bodyGroup.add(pupil);
          const lid = new THREE.Mesh(new THREE.SphereGeometry(0.088, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.46), matLightP);
          lid.position.set(ex, 0.115, 0.26);
          lid.rotation.x = 0.22;
          bodyGroup.add(lid);
        });

        [-1, 1].forEach(side => {
          const wing = new THREE.Mesh(new THREE.SphereGeometry(0.20, 16, 16), matLightP);
          wing.position.set(side * 0.30, -0.03, -0.04);
          wing.scale.set(0.42, 0.82, 1.12);
          wing.castShadow = true;
          bodyGroup.add(wing);
        });
      } else {
        // 4P 霞光粉鹦
        const matPinkBody = new THREE.MeshStandardMaterial({ color: 0xFFE4F1, roughness: 0.48, envMapIntensity: 1.15 });
        const matPinkWing = new THREE.MeshStandardMaterial({ color: 0xF45B9A, roughness: 0.36, metalness: 0.12 });
        const matCrestGold = new THREE.MeshStandardMaterial({ color: 0xFDE047, roughness: 0.30, metalness: 0.25 });
        const matCrestPink = new THREE.MeshStandardMaterial({ color: 0xEC4899, roughness: 0.34, metalness: 0.15 });
        const matBeak = new THREE.MeshStandardMaterial({ color: 0x701A4B, roughness: 0.32 });
        const matBlush = new THREE.MeshStandardMaterial({ color: 0xFB7185, roughness: 0.48 });
        const matEyeSmile = new THREE.MeshStandardMaterial({ color: 0x1E1B4B, roughness: 0.2 });

        const torso = new THREE.Mesh(new THREE.SphereGeometry(0.34, 24, 24), matPinkBody);
        torso.scale.set(1.0, 1.0, 0.96);
        torso.castShadow = true;
        bodyGroup.add(torso);

        [0.15, -0.22, -0.58, -0.92].forEach((ang, idx) => {
          const feather = new THREE.Mesh(new THREE.ConeGeometry(0.082, 0.42 - idx * 0.03, 10), idx % 2 === 0 ? matCrestPink : matCrestGold);
          feather.position.set(0, 0.38 - idx * 0.045, 0.05 - idx * 0.085);
          feather.rotation.x = ang - 0.32;
          feather.scale.set(0.5, 1.0, 1.25);
          feather.castShadow = true;
          bodyGroup.add(feather);
        });

        [-0.145, 0.145].forEach(ex => {
          const smileArc = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.02, 8, 16, Math.PI), matEyeSmile);
          smileArc.position.set(ex, 0.095, 0.315);
          bodyGroup.add(smileArc);

          const blush = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 12), matBlush);
          blush.position.set(ex * 1.12, 0.015, 0.295);
          blush.scale.set(1.2, 0.7, 0.38);
          bodyGroup.add(blush);
        });

        const beak = new THREE.Mesh(new THREE.SphereGeometry(0.082, 14, 14), matBeak);
        beak.position.set(0, 0.05, 0.355);
        beak.scale.set(0.85, 1.15, 1.2);
        bodyGroup.add(beak);

        [-1, 1].forEach(side => {
          const wing = new THREE.Mesh(new THREE.SphereGeometry(0.20, 16, 16), matPinkWing);
          wing.position.set(side * 0.30, -0.04, -0.03);
          wing.scale.set(0.42, 0.88, 1.12);
          wing.castShadow = true;
          bodyGroup.add(wing);
        });
      }

      return avatar;
    }

    function createBird3DModel(colorKey) {
      const group = new THREE.Group();
      const shared = getSharedPedestalColorAssets(colorKey);

      // 高对比微光珍珠底座圆盘（同族 4 只共享几何体与材质；改由脚底 2 三角面 Contact Shadow 呈现柔影）
      const discMesh = new THREE.Mesh(pedestalSharedAssets.discGeo, shared.discMats);
      discMesh.position.y = 0.075;
      discMesh.castShadow = false;
      discMesh.receiveShadow = false;
      discMesh.matrixAutoUpdate = false;
      discMesh.updateMatrix();
      group.add(discMesh);

      // 鎏金/星银外环轮廓（极大增强棋子与同色停机坪的分离度）
      const rimMesh = new THREE.Mesh(pedestalSharedAssets.rimGeo, shared.rimMat);
      rimMesh.rotation.x = Math.PI / 2;
      rimMesh.position.y = 0.152;
      rimMesh.castShadow = false;
      rimMesh.receiveShadow = false;
      rimMesh.matrixAutoUpdate = false;
      rimMesh.updateMatrix();
      group.add(rimMesh);

      // 底部高对比微光圆环贴地光晕
      const haloMesh = new THREE.Mesh(pedestalSharedAssets.haloGeo, shared.haloMat);
      haloMesh.rotation.x = -Math.PI / 2;
      haloMesh.position.y = 0.016;
      haloMesh.castShadow = false;
      haloMesh.receiveShadow = false;
      haloMesh.matrixAutoUpdate = false;
      haloMesh.updateMatrix();
      group.add(haloMesh);

      // 可替换的模型锚点（外部 piece_{color}.glb 存在时将无缝替换此锚点内节点！）
      const avatarAnchor = new THREE.Group();
      avatarAnchor.name = 'aeroAvatarAnchor';
      avatarAnchor.add(createProceduralBirdAvatar(colorKey));
      group.add(avatarAnchor);

      return group;
    }

    // =========================================================================
    // 7. 外部精美 .glb 模型 & 360° 天空盒静默自动探测与无缝替换系统
    // =========================================================================
    let externalAssetsProbed = false;
    const loadedExternalSlots = {};

    async function silentProbeResource(url) {
      // 1) 优先支持离线预注入（如 file:// 客户端打包 .glb.js）
      if (global.OFFLINE_AERO_GLBS && global.OFFLINE_AERO_GLBS[url]) {
        return { kind: 'offline', payload: global.OFFLINE_AERO_GLBS[url] };
      }
      // 2) 若外部声明了自定义资产清单且明确不在清单内，则零网络探测
      if (Array.isArray(global.__AERO_ASSET_MANIFEST__)) {
        if (!global.__AERO_ASSET_MANIFEST__.includes(url)) return null;
        return { kind: 'url', url };
      }
      // 3) file:// 协议下避免 fetch CORS 报错，直接安全跳过
      if (!global.location || global.location.protocol === 'file:') return null;
      // 4) 仅在存在自定义配置开关或标准 HTTP 探测返回 200 且非 HTML 兜底页时才加载
      try {
        const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
        if (!res || !res.ok) return null;
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html')) return null;
        return { kind: 'url', url };
      } catch (e) {
        return null;
      }
    }

    function normalizeGLBToHeight(root, targetHeight, baseY = 0, envIntensity = 0.92, allowShadow = false) {
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const h = Math.max(size.y, 0.01);
      const s = targetHeight / h;
      root.scale.setScalar(s);
      root.position.set(-center.x * s, baseY - box.min.y * s, -center.z * s);
      root.traverse(n => {
        if (n.isMesh && n.material) {
          // 零压缩纯渲染提速：高模 GLB 默认关闭实时 castShadow / receiveShadow，避免 GPU 二次阴影通道渲染
          n.castShadow = !!allowShadow;
          n.receiveShadow = !!allowShadow;
          if (n.geometry && global.markSharedAsset) global.markSharedAsset(n.geometry);
          const mats = Array.isArray(n.material) ? n.material : [n.material];
          mats.forEach(m => {
            if (m.map && THREE.sRGBEncoding) m.map.encoding = THREE.sRGBEncoding;
            m.envMapIntensity = envIntensity;
            m.needsUpdate = true;
            if (global.markSharedAsset) {
              global.markSharedAsset(m);
              if (m.map) global.markSharedAsset(m.map);
            }
          });
        }
      });
      const wrap = new THREE.Group();
      wrap.add(root);
      return wrap;
    }

    function loadGLBFromProbe(probe) {
      return new Promise(resolve => {
        if (typeof THREE === 'undefined' || typeof THREE.GLTFLoader !== 'function') {
          resolve(null);
          return;
        }
        const loader = new THREE.GLTFLoader();
        if (probe.kind === 'offline' && probe.payload) {
          try {
            const bin = typeof probe.payload === 'string'
              ? Uint8Array.from(atob(probe.payload), ch => ch.charCodeAt(0)).buffer
              : probe.payload;
            loader.parse(bin, '', gltf => resolve(gltf && gltf.scene ? gltf.scene : null), () => resolve(null));
          } catch (e) {
            resolve(null);
          }
          return;
        }
        loader.load(
          probe.url,
          gltf => resolve(gltf && gltf.scene ? gltf.scene : null),
          undefined,
          () => resolve(null)
        );
      });
    }

    function applyCustomPieceModel(colorKey, templateRoot) {
      // 高模定制小鸟关闭实时阴影，改用脚底共享 2 三角面 Contact Shadow
      const normalized = normalizeGLBToHeight(templateRoot, 1.24, 0.05, 0.28, false);
      // 柔和压低过强顶光泛白，让 2K 潮玩彩绘贴图的浓郁蓝/黄/紫/粉色彩 100% 真实还原
      normalized.traverse(n => {
        if (n.isMesh && n.material) {
          n.castShadow = false;
          n.receiveShadow = false;
          const mats = Array.isArray(n.material) ? n.material : [n.material];
          mats.forEach(m => {
            if (m.color) m.color.setHex(0xD4D4D4);
            if (typeof m.roughness === 'number') m.roughness = Math.max(m.roughness, 0.52);
            m.needsUpdate = true;
          });
        }
      });
      // Python 实测校准：4 只定制灵禽 GLB 局部正脸（双眼与鸟喙）均精准朝向 +X（90°），
      // 而飞行棋前进轴 Math.atan2(dx, dz) 对应局部 +Z，绕 Y 轴旋转 -Math.PI/2 严格对齐前进方向！
      const yawFix = {
        blue: -Math.PI / 2,
        yellow: -Math.PI / 2,
        purple: -Math.PI / 2,
        pink: -Math.PI / 2
      };
      if (typeof yawFix[colorKey] === 'number') normalized.rotation.y = yawFix[colorKey];
      if (global.markSharedAsset) global.markSharedAsset(normalized);

      (birdMeshes[colorKey] || []).forEach(pieceGroup => {
        const anchor = pieceGroup.getObjectByName('aeroAvatarAnchor');
        if (!anchor) return;
        while (anchor.children.length > 0) {
          const old = anchor.children[0];
          anchor.remove(old);
          if (global.disposeObject3D) global.disposeObject3D(old);
        }
        // Three.js clone(true) 仅克隆节点变换，同族 4 只小鸟 100% 共享同一份 BufferGeometry 与 Material 实例
        const inst = normalized.clone(true);
        inst.updateMatrixWorld(true);
        inst.traverse(node => {
          node.matrixAutoUpdate = false;
          node.updateMatrix();
        });
        anchor.add(inst);
        anchor.matrixAutoUpdate = false;
        anchor.updateMatrix();
        pieceGroup.updateMatrixWorld(true);
      });
      loadedExternalSlots['piece_' + colorKey] = true;
    }

    function applyCustomCenterCrown(templateRoot) {
      if (!centerCrownGroup) return;
      // 关闭 9.9 万面中央星冠高模实时阴影，节省每帧 GPU 阴影通道开销
      const normalized = normalizeGLBToHeight(templateRoot, 1.42, 0.025, 1.05, false);
      while (centerCrownGroup.children.length > 0) {
        const old = centerCrownGroup.children[0];
        centerCrownGroup.remove(old);
        if (global.disposeObject3D) global.disposeObject3D(old);
      }
      normalized.updateMatrixWorld(true);
      normalized.traverse(node => {
        node.matrixAutoUpdate = false;
        node.updateMatrix();
      });
      centerCrownGroup.add(normalized);
      crownCrystalMesh = null;
      loadedExternalSlots.center_crown = true;
    }

    function applyCustomBoardFrame(templateRoot) {
      if (!boardFrameGroup) return;
      templateRoot.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(templateRoot);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const maxSpan = Math.max(size.x, size.z, 0.01);
      // 实测 board_frame.glb 内框/外框比例为 0.7309，按内框精准环抱 BOARD_WORLD_SIZE 零遮挡缩放
      const targetOuterW = BOARD_WORLD_SIZE / 0.728;
      const sxz = targetOuterW / maxSpan;
      const sy = sxz * 0.44;
      templateRoot.scale.set(sxz, sy, sxz);
      box.setFromObject(templateRoot);
      box.getSize(size);
      box.getCenter(center);
      // 实测凹槽托盘顶面位于总高的 41.8% 处，将其精准沉降至 Y = -0.05（棋盘面正下方），凸出精雕边框自然环抱四周
      const trayTopLocalY = box.min.y + size.y * 0.418;
      templateRoot.position.set(-center.x, -0.05 - trayTopLocalY, -center.z);
      templateRoot.traverse(n => {
        if (n.isMesh && n.material) {
          // 关闭 9.8 万面精雕边框高模的实时阴影计算
          n.castShadow = false;
          n.receiveShadow = false;
          const mats = Array.isArray(n.material) ? n.material : [n.material];
          mats.forEach(m => {
            if (m.map && THREE.sRGBEncoding) m.map.encoding = THREE.sRGBEncoding;
            m.envMapIntensity = 0.82;
            m.needsUpdate = true;
          });
        }
      });
      while (boardFrameGroup.children.length > 0) {
        const old = boardFrameGroup.children[0];
        boardFrameGroup.remove(old);
        if (global.disposeObject3D) global.disposeObject3D(old);
      }
      boardFrameGroup.matrixAutoUpdate = true;
      boardFrameGroup.add(templateRoot);
      boardFrameGroup.updateMatrixWorld(true);
      // 完全静止的高模边框首次定位完成后冻结局部矩阵，省去每帧矩阵重算
      templateRoot.traverse(node => {
        node.matrixAutoUpdate = false;
        node.updateMatrix();
      });
      boardFrameGroup.matrixAutoUpdate = false;
      boardFrameGroup.updateMatrix();
      loadedExternalSlots.board_frame = true;
    }

    function applyCustomSkyTexture(isDaySlot, url) {
      if (!scene || typeof THREE === 'undefined') return;
      const texLoader = new THREE.TextureLoader();
      texLoader.load(url, tex => {
        if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
        if (global.markSharedAsset) global.markSharedAsset(tex);
        const geo = new THREE.SphereGeometry(54, 32, 20);
        const mat = new THREE.MeshBasicMaterial({
          map: tex,
          side: THREE.BackSide,
          transparent: true,
          opacity: isDaySlot ? (isDayTime ? 1 : 0) : (isDayTime ? 0 : 1),
          depthWrite: false
        });
        const dome = new THREE.Mesh(geo, mat);
        if (isDaySlot) {
          if (skyDomeDay) { scene.remove(skyDomeDay); if (global.disposeObject3D) global.disposeObject3D(skyDomeDay); }
          skyDomeDay = dome;
          scene.add(skyDomeDay);
          loadedExternalSlots.sky_day = true;
        } else {
          if (skyDomeNight) { scene.remove(skyDomeNight); if (global.disposeObject3D) global.disposeObject3D(skyDomeNight); }
          skyDomeNight = dome;
          scene.add(skyDomeNight);
          loadedExternalSlots.sky_night = true;
        }
      }, undefined, () => {});
    }

    async function probeAndHotSwapExternalAssets(force = false) {
      if (externalAssetsProbed && !force) return;
      externalAssetsProbed = true;

      for (const colorKey of BASE_PLAYERS) {
        const slotKey = 'piece_' + colorKey;
        const probe = await silentProbeResource(EXTERNAL_ASSET_SLOTS[slotKey]);
        if (probe) {
          const glbScene = await loadGLBFromProbe(probe);
          if (glbScene) applyCustomPieceModel(colorKey, glbScene);
        }
      }

      const crownProbe = await silentProbeResource(EXTERNAL_ASSET_SLOTS.center_crown);
      if (crownProbe) {
        const crownScene = await loadGLBFromProbe(crownProbe);
        if (crownScene) applyCustomCenterCrown(crownScene);
      }

      const frameProbe = await silentProbeResource(EXTERNAL_ASSET_SLOTS.board_frame);
      if (frameProbe) {
        const frameScene = await loadGLBFromProbe(frameProbe);
        if (frameScene) applyCustomBoardFrame(frameScene);
      }

      if (EXTERNAL_ASSET_SLOTS.sky_day) {
        const daySkyProbe = await silentProbeResource(EXTERNAL_ASSET_SLOTS.sky_day);
        if (daySkyProbe && daySkyProbe.url) applyCustomSkyTexture(true, daySkyProbe.url);
      }

      if (EXTERNAL_ASSET_SLOTS.sky_night) {
        const nightSkyProbe = await silentProbeResource(EXTERNAL_ASSET_SLOTS.sky_night);
        if (nightSkyProbe && nightSkyProbe.url) applyCustomSkyTexture(false, nightSkyProbe.url);
      }
    }

    // =========================================================================
    // 8. Three.js 3D 舞台引擎、PMREM 反射、弹性微运镜与发光弧线落点预览
    // =========================================================================
    let scene, camera, renderer, boardGroup;
    let boardBackdropMat = null;
    let tilesOverlayMat = null;
    let boardFrameGroup = null;
    let centerCrownGroup = null;
    let skyDomeDay = null, skyDomeNight = null;
    let sunLight = null, hemiLight = null, rimLight = null, moonAccentLight = null;

    let currentDayMix = 1.0;
    let targetDayMix = 1.0;

    // 摄像机轨道 + 弹性微运镜系统
    let camYaw = 0;
    let camPitch = 0.86;
    let isTopDownCamera = false;
    let isDraggingCam = false;
    let dragStart = { x: 0, y: 0 };
    let raycaster = null;
    let pointerVec = null;

    const camDynamic = {
      focusX: 0,
      focusZ: 0,
      targetFocusX: 0,
      targetFocusZ: 0,
      zoomOffset: 0,
      targetZoomOffset: 0,
      shakeAmp: 0,
      holdUntilMs: 0
    };

    function triggerCameraFocusImpulse(wx, wz, zoomDelta = -2.8, shakeAmp = 0.0, holdMs = 580) {
      if (isTopDownCamera) {
        camDynamic.shakeAmp = Math.max(camDynamic.shakeAmp, shakeAmp * 0.7);
        return;
      }
      camDynamic.targetFocusX = Math.max(-5.5, Math.min(5.5, wx * 0.42));
      camDynamic.targetFocusZ = Math.max(-5.5, Math.min(5.5, wz * 0.42));
      camDynamic.targetZoomOffset = zoomDelta;
      camDynamic.shakeAmp = Math.max(camDynamic.shakeAmp, shakeAmp);
      camDynamic.holdUntilMs = performance.now() + holdMs;
    }

    function updateCameraTransform(nowMs = performance.now(), dt = 0.016) {
      if (!camera) return;

      if (nowMs > camDynamic.holdUntilMs) {
        camDynamic.targetFocusX = 0;
        camDynamic.targetFocusZ = 0;
        camDynamic.targetZoomOffset = 0;
      }

      const smooth = 1 - Math.exp(-7.5 * dt);
      camDynamic.focusX += (camDynamic.targetFocusX - camDynamic.focusX) * smooth;
      camDynamic.focusZ += (camDynamic.targetFocusZ - camDynamic.focusZ) * smooth;
      camDynamic.zoomOffset += (camDynamic.targetZoomOffset - camDynamic.zoomOffset) * smooth;

      let shakeX = 0, shakeY = 0;
      if (camDynamic.shakeAmp > 0.002) {
        shakeX = (Math.random() - 0.5) * camDynamic.shakeAmp;
        shakeY = (Math.random() - 0.5) * camDynamic.shakeAmp;
        camDynamic.shakeAmp *= Math.exp(-9.0 * dt);
      } else {
        camDynamic.shakeAmp = 0;
      }

      const baseDist = isTopDownCamera ? 23.8 : 24.8;
      const dist = Math.max(14.5, baseDist + camDynamic.zoomOffset);
      const effPitch = isTopDownCamera ? 1.54 : camPitch;
      const effYaw = isTopDownCamera ? 0 : camYaw;

      camera.position.x = camDynamic.focusX + dist * Math.cos(effPitch) * Math.sin(effYaw) + shakeX;
      camera.position.y = dist * Math.sin(effPitch) + shakeY;
      camera.position.z = camDynamic.focusZ + dist * Math.cos(effPitch) * Math.cos(effYaw);
      camera.lookAt(camDynamic.focusX, -0.18, camDynamic.focusZ);
    }

    // 所有 16 只 3D 棋子实体映射表 + 轻量射线碰撞代理 + 共享接触柔影
    const birdMeshes = { blue: [], yellow: [], purple: [], pink: [] };
    const hitProxyMeshes = [];
    const hitProxyMeshesByColor = { blue: [], yellow: [], purple: [], pink: [] };
    const contactShadowMeshes = { blue: [], yellow: [], purple: [], pink: [] };
    let crownCrystalMesh = null;
    let highlightRings = [];

    // =========================================================================
    // 全局「极速 / 均衡 / 超清」画质档位实时联动（零压缩纯渲染提速）
    // =========================================================================
    const AERO_PERF_TIER_KEY = 'ZLL_CLIENT_PERF_TIER_V1';
    const AERO_SETTINGS_KEY = 'ZLL_CLIENT_GAME_SETTINGS_V1';
    let currentAeroQualityTier = 'fast';
    let currentAeroShadowsOverride = 'off';
    let lastQualityPollMs = 0;
    let qualityListenersBound = false;

    function readGlobalAeroQualityState() {
      let tier = 'fast';
      let shadowsOverride = 'off';
      try {
        const savedTier = localStorage.getItem(AERO_PERF_TIER_KEY);
        if (savedTier === 'fast' || savedTier === 'balanced' || savedTier === 'ultra') {
          tier = savedTier;
        }
      } catch (e) {}
      try {
        let obj = null;
        if (typeof global.getClientGameSettings === 'function') {
          obj = global.getClientGameSettings();
        } else {
          const raw = localStorage.getItem(AERO_SETTINGS_KEY);
          if (raw) obj = JSON.parse(raw);
        }
        if (obj && typeof obj === 'object') {
          const altTier = obj.perfTier || obj.perfQuality || obj.quality;
          if (altTier === 'fast' || altTier === 'balanced' || altTier === 'ultra') {
            if (!localStorage.getItem(AERO_PERF_TIER_KEY)) tier = altTier;
          }
          if (typeof obj.shadowsOverride === 'string') {
            shadowsOverride = obj.shadowsOverride;
          }
        }
      } catch (e) {}
      return { tier, shadowsOverride };
    }

    function applyAeroQualityTier(tier, force = false, explicitShadowsOverride = null) {
      const normalizedTier = (tier === 'balanced' || tier === 'ultra') ? tier : 'fast';
      const shOv = explicitShadowsOverride !== null ? explicitShadowsOverride : currentAeroShadowsOverride;
      if (!force && normalizedTier === currentAeroQualityTier && shOv === currentAeroShadowsOverride) {
        return;
      }
      currentAeroQualityTier = normalizedTier;
      currentAeroShadowsOverride = shOv;

      const dpr = global.devicePixelRatio || 1;
      let targetPR = 1.0;
      let enableShadowMap = false;
      if (normalizedTier === 'ultra') {
        targetPR = Math.min(dpr, 1.75);
        enableShadowMap = (shOv !== 'off');
      } else if (normalizedTier === 'balanced') {
        targetPR = Math.min(dpr, 1.3);
        enableShadowMap = false;
      } else {
        targetPR = 1.0;
        enableShadowMap = false;
      }

      if (renderer) {
        renderer.setPixelRatio(targetPR);
        const prevShadow = !!renderer.shadowMap.enabled;
        renderer.shadowMap.enabled = enableShadowMap;
        if (sunLight) {
          sunLight.castShadow = enableShadowMap;
        }
        if (prevShadow !== enableShadowMap && scene) {
          scene.traverse(obj => {
            if (obj.isMesh && obj.material && obj.userData && obj.userData.canReceiveShadow) {
              obj.receiveShadow = enableShadowMap;
              const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
              mats.forEach(m => { m.needsUpdate = true; });
            }
          });
          if (enableShadowMap) renderer.shadowMap.needsUpdate = true;
        }
        onStageResize();
      }
    }

    function syncAeroQualityFromGlobal(force = false) {
      const st = readGlobalAeroQualityState();
      applyAeroQualityTier(st.tier, force, st.shadowsOverride);
    }

    function bindAeroQualityListeners() {
      if (qualityListenersBound) return;
      qualityListenersBound = true;

      // 1) 劫持全局 updateClientSetting / resetClientGameSettings 实现零延迟联动
      if (typeof global.updateClientSetting === 'function' && !global.updateClientSetting.__aeroQualityWrapped) {
        const origUpdate = global.updateClientSetting;
        const wrappedUpdate = function () {
          const ret = origUpdate.apply(this, arguments);
          syncAeroQualityFromGlobal(false);
          return ret;
        };
        wrappedUpdate.__aeroQualityWrapped = true;
        global.updateClientSetting = wrappedUpdate;
      }
      if (typeof global.resetClientGameSettings === 'function' && !global.resetClientGameSettings.__aeroQualityWrapped) {
        const origReset = global.resetClientGameSettings;
        const wrappedReset = function () {
          const ret = origReset.apply(this, arguments);
          syncAeroQualityFromGlobal(false);
          return ret;
        };
        wrappedReset.__aeroQualityWrapped = true;
        global.resetClientGameSettings = wrappedReset;
      }

      // 2) 监听顶栏 FPS 画质抽屉按钮与设置面板按钮点击（兼容闭合作用域 applyClientPerfTier）
      document.addEventListener('click', (e) => {
        const target = e.target && e.target.closest
          ? e.target.closest('#zll-client-fps-hud button[data-tier], #set-tier-fast, #set-tier-balanced, #set-tier-ultra, #set-shadow-on, #set-shadow-off')
          : null;
        if (target) {
          setTimeout(() => syncAeroQualityFromGlobal(false), 0);
        }
      }, true);

      // 3) 监听跨页 storage 与自定义档位事件
      global.addEventListener('storage', (e) => {
        if (!e || !e.key || e.key === AERO_PERF_TIER_KEY || e.key === AERO_SETTINGS_KEY) {
          syncAeroQualityFromGlobal(false);
        }
      });
      global.addEventListener('zll-perf-tier-change', () => syncAeroQualityFromGlobal(false));
    }

    function updatePieceContactShadow(color, idx, mesh) {
      const cs = contactShadowMeshes[color] && contactShadowMeshes[color][idx];
      if (!cs || !mesh) return;
      const piece = gameState[color] && gameState[color][idx];
      cs.position.x = mesh.position.x;
      cs.position.z = mesh.position.z;
      const baseSc = (piece && piece.state === 'done') ? 0.72 : 1.0;
      const heightFactor = Math.max(0.42, 1.0 - Math.max(0, mesh.position.y) * 0.16);
      const s = baseSc * heightFactor;
      cs.scale.set(s, s, 1);
    }

    // 发光弧线落点预览组（Hover Preview）
    let previewGroup = null;
    let hoveredPieceKey = null; // e.g. "blue:0"
    let lastHoverRaycastMs = 0;
    let previewPulseRing = null;
    let previewBeaconMesh = null;

    function clearMovePreview() {
      hoveredPieceKey = null;
      if (previewGroup) {
        while (previewGroup.children.length > 0) {
          const ch = previewGroup.children[0];
          previewGroup.remove(ch);
          if (global.disposeObject3D) global.disposeObject3D(ch);
        }
      }
      previewPulseRing = null;
      previewBeaconMesh = null;
      const stageEl = document.getElementById('aero-3d-stage');
      if (stageEl) stageEl.classList.remove('is-hover-piece');
      const pill = document.getElementById('aero-preview-pill');
      if (pill) {
        pill.classList.add('hidden');
        pill.classList.remove('is-danger', 'is-bonus');
      }
    }

    // 100% 镜像真实走法规则的落点预测纯函数
    function simulatePieceMovePreview(color, idx, steps) {
      const piece = gameState[color][idx];
      const fac = FACTIONS_CONFIG[color];
      const origin = getPieceTargetWorldPos(color, idx);
      const hasEnemyAt = (tPos) => players.some(
        p => p !== color && gameState[p].some(b => b.state === 'active' && b.pos === tPos)
      );

      if (piece.state === 'home') {
        const dest = gridToWorld(fac.readySpot[0], fac.readySpot[1]);
        return {
          segments: [{ from: origin, to: dest, kind: 'normal' }],
          finalPos: dest,
          stomp: false,
          bonus: false,
          crown: false,
          label: '起飞进驻航道起飞口'
        };
      }

      let simState = piece.state;
      let simPos = piece.pos;
      let simSteps = piece.steps;
      let runDir = 1;

      if (simState === 'ready') {
        simState = 'active';
        simPos = fac.startTile;
        simSteps = 1;
        for (let s = 1; s < steps; s++) {
          simPos = (simPos + 1) % 52;
          simSteps++;
        }
      } else if (simState === 'active') {
        for (let s = 0; s < steps; s++) {
          if (simState === 'active') {
            if (simSteps >= 37) {
              simState = 'runway';
              simPos = 0;
              simSteps++;
              runDir = 1;
            } else {
              simPos = (simPos + 1) % 52;
              simSteps++;
            }
          } else {
            if (simPos === 5) runDir = -1;
            else if (simPos === 0 && runDir === -1) runDir = 1;
            simPos += runDir;
          }
        }
      } else if (simState === 'runway') {
        for (let s = 0; s < steps; s++) {
          if (simPos === 5) runDir = -1;
          else if (simPos === 0 && runDir === -1) runDir = 1;
          simPos += runDir;
        }
      }

      const toWorld = (st, pos) => {
        if (st === 'active') {
          const gp = TRACK_GRID_COORDS[pos];
          return gridToWorld(gp[0], gp[1]);
        }
        const gp = fac.runway[Math.min(5, pos)];
        return gridToWorld(gp[0], gp[1]);
      };

      const firstDest = toWorld(simState, simPos);
      const segments = [{ from: origin, to: firstDest, kind: 'normal' }];
      let stomp = false;
      let bonus = false;
      let crown = false;
      let tags = [];

      if (simState === 'runway') {
        if (simPos === 5) {
          crown = true;
          tags.push('抵达终点 · 凯旋加冕');
        } else {
          tags.push(`冲刺航道第 ${simPos + 1} 格`);
        }
        return {
          segments,
          finalPos: firstDest,
          stomp,
          bonus: crown,
          crown,
          label: tags.join(' / ')
        };
      }

      // 外环检查：撞子、跨道捷径、同色连跳
      if (hasEnemyAt(simPos)) {
        stomp = true;
        tags.push('踩爆敌机回城！');
      }

      let curWorld = firstDest;
      if (simPos === fac.shortcutTrigger) {
        bonus = true;
        tags.push('触发星轨跨道捷径！');
        simPos = fac.shortcutDest;
        simSteps += 12;
        const scWorld = toWorld('active', simPos);
        segments.push({ from: curWorld, to: scWorld, kind: 'shortcut' });
        curWorld = scWorld;
        if (hasEnemyAt(simPos)) {
          stomp = true;
          tags.push('捷径终点踩爆敌机！');
        }
      } else if (TILE_CYCLE[simPos % 4] === color && simSteps + 4 <= 37) {
        bonus = true;
        tags.push('同色顺风连跳 +4 格');
        simPos = (simPos + 4) % 52;
        simSteps += 4;
        const hopWorld = toWorld('active', simPos);
        segments.push({ from: curWorld, to: hopWorld, kind: 'hop' });
        curWorld = hopWorld;
        if (hasEnemyAt(simPos)) {
          stomp = true;
          tags.push('连跳踩爆敌机！');
        }
        if (simPos === fac.shortcutTrigger) {
          tags.push('二段奇袭跨道飞跃！');
          simPos = fac.shortcutDest;
          simSteps += 12;
          const sc2 = toWorld('active', simPos);
          segments.push({ from: curWorld, to: sc2, kind: 'shortcut' });
          curWorld = sc2;
          if (hasEnemyAt(simPos)) {
            stomp = true;
            tags.push('二段终结踩爆！');
          }
        }
      }

      if (tags.length === 0) tags.push(`前进 ${steps} 步落点`);
      return {
        segments,
        finalPos: curWorld,
        stomp,
        bonus,
        crown,
        label: tags.join(' · ')
      };
    }

    function showMovePreviewForPiece(color, idx) {
      if (!previewGroup || !window.THREE) return;
      const key = `${color}:${idx}`;
      if (hoveredPieceKey === key) return;
      clearMovePreview();
      hoveredPieceKey = key;

      const sim = simulatePieceMovePreview(color, idx, pendingDice);
      const stageEl = document.getElementById('aero-3d-stage');
      if (stageEl) stageEl.classList.add('is-hover-piece');

      // 绘制每一段发光抛物弧线
      sim.segments.forEach((seg, sIdx) => {
        const start = new THREE.Vector3(seg.from.x, 0.36, seg.from.z);
        const end = new THREE.Vector3(seg.to.x, 0.16, seg.to.z);
        const dist = start.distanceTo(end);
        const mid = new THREE.Vector3(
          (start.x + end.x) * 0.5,
          Math.min(3.6, Math.max(1.25, dist * 0.36 + (seg.kind === 'shortcut' ? 1.1 : 0.35))),
          (start.z + end.z) * 0.5
        );
        const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
        const arcColor = sim.stomp && sIdx === sim.segments.length - 1
          ? 0xFB7185
          : (seg.kind !== 'normal' ? 0xFDE047 : COLOR_MAP[color].glowHex);

        const tubeGeo = new THREE.TubeGeometry(curve, 28, seg.kind === 'shortcut' ? 0.055 : 0.042, 8, false);
        const tubeMat = new THREE.MeshBasicMaterial({
          color: arcColor,
          transparent: true,
          opacity: 0.88
        });
        previewGroup.add(new THREE.Mesh(tubeGeo, tubeMat));

        // 若有中间跳板落点，画一个小金圈
        if (sIdx < sim.segments.length - 1) {
          const midRing = new THREE.Mesh(
            new THREE.RingGeometry(0.24, 0.34, 24),
            new THREE.MeshBasicMaterial({ color: 0xFDE047, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
          );
          midRing.rotation.x = -Math.PI / 2;
          midRing.position.set(seg.to.x, 0.05, seg.to.z);
          previewGroup.add(midRing);
        }
      });

      // 落点星柱 + 脉冲光环
      const markerColor = sim.stomp ? 0xF43F5E : (sim.crown || sim.bonus ? 0xFDE047 : 0x38BDF8);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.32, 0.52, 32),
        new THREE.MeshBasicMaterial({ color: markerColor, transparent: true, opacity: 0.92, side: THREE.DoubleSide })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(sim.finalPos.x, 0.055, sim.finalPos.z);
      previewGroup.add(ring);
      previewPulseRing = ring;

      const beaconGeo = new THREE.CylinderGeometry(0.06, 0.24, 1.45, 16, 1, true);
      const beaconMat = new THREE.MeshBasicMaterial({
        color: markerColor,
        transparent: true,
        opacity: 0.36,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      const beacon = new THREE.Mesh(beaconGeo, beaconMat);
      beacon.position.set(sim.finalPos.x, 0.74, sim.finalPos.z);
      previewGroup.add(beacon);
      previewBeaconMesh = beacon;

      // 更新右下角悬浮落点战术提示胶囊
      const pill = document.getElementById('aero-preview-pill');
      const txt = document.getElementById('aero-preview-text');
      if (pill && txt) {
        txt.innerText = sim.label;
        pill.classList.remove('hidden', 'is-danger', 'is-bonus');
        if (sim.stomp) pill.classList.add('is-danger');
        else if (sim.bonus || sim.crown) pill.classList.add('is-bonus');
      }
    }

    function handle3DHover(e) {
      if (!waitingForPlayerChoice || isVotePaused || isMatchPaused || matchEnded || isAnimatingMove) {
        if (hoveredPieceKey) clearMovePreview();
        return;
      }
      const now = performance.now();
      if (now - lastHoverRaycastMs < 36) return;
      lastHoverRaycastMs = now;

      if (!raycaster || !camera || !boardGroup || !renderer) return;
      const curColor = players[activePlayerIdx];
      if (!isHumanActiveTurn(curColor)) {
        if (hoveredPieceKey) clearMovePreview();
        return;
      }

      const rect = renderer.domElement.getBoundingClientRect();
      pointerVec.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerVec.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerVec, camera);

      // 零 CPU 卡顿：仅对当前阵营 4 个 12 三角面隐形碰撞代理做非递归射线检测（48 面 vs 原 39 万面）
      const candidates = hitProxyMeshesByColor[curColor] || [];
      const intersects = raycaster.intersectObjects(candidates, false);
      for (const hit of intersects) {
        const ud = hit.object && hit.object.userData;
        if (ud && ud.color === curColor) {
          const idx = ud.index;
          if (isPieceEligibleForMove(gameState[curColor][idx], lastDiceValue)) {
            showMovePreviewForPiece(curColor, idx);
            return;
          }
        }
      }
      if (hoveredPieceKey) clearMovePreview();
    }

    // =========================================================================
    // 9. 浮空艺术字播报 + 昼夜全屏扫光横幅控制
    // =========================================================================
    let actionBannerTimer = null;
    function showActionBanner(tag, text, fxClass = 'fx-shortcut') {
      const el = document.getElementById('aero-action-banner');
      const tagEl = document.getElementById('aero-action-banner-tag');
      const txtEl = document.getElementById('aero-action-banner-text');
      if (!el || !txtEl) return;
      if (actionBannerTimer) clearTimeout(actionBannerTimer);

      el.classList.remove('hidden', 'is-active', 'fx-shortcut', 'fx-stomp', 'fx-crown');
      void el.offsetWidth; // 重置动画
      if (tagEl) tagEl.innerText = tag;
      txtEl.innerText = text;
      el.classList.add(fxClass, 'is-active');

      actionBannerTimer = setTimeout(() => {
        el.classList.add('hidden');
        el.classList.remove('is-active');
      }, 1500);
    }

    let dayNightBannerTimer = null;
    function triggerDayNightTransitionFX(toDay) {
      const sweep = document.getElementById('aero-daynight-sweep');
      if (sweep) {
        sweep.classList.remove('is-day-sweep', 'is-night-sweep');
        void sweep.offsetWidth;
        sweep.classList.add(toDay ? 'is-day-sweep' : 'is-night-sweep');
      }

      const banner = document.getElementById('aero-daynight-banner');
      if (!banner) return;
      if (dayNightBannerTimer) clearTimeout(dayNightBannerTimer);

      const iconEl = document.getElementById('aero-dn-banner-icon');
      const kickerEl = document.getElementById('aero-dn-banner-kicker');
      const titleEl = document.getElementById('aero-dn-banner-title');
      const subEl = document.getElementById('aero-dn-banner-sub');

      banner.classList.remove('hidden', 'is-visible', 'is-day', 'is-night');
      void banner.offsetWidth;
      banner.classList.add(toDay ? 'is-day' : 'is-night', 'is-visible');

      if (iconEl) iconEl.innerHTML = toDay ? SVG_SUN : SVG_MOON;
      if (kickerEl) kickerEl.innerText = toDay ? 'DAYBREAK SHIFT' : 'STARFALL ECLIPSE';
      if (titleEl) titleEl.innerText = toDay ? '白昼晴空 · 顺风气流' : '极夜星月 · 夜袭迷雾';
      if (subEl) subEl.innerText = toDay
        ? '暖阳驱散夜雾，白昼顺风突击与强气流机制已激活'
        : '繁星流萤点亮星湖，黑夜夜袭出动与迷航机制已激活';

      dayNightBannerTimer = setTimeout(() => {
        banner.classList.add('hidden');
        banner.classList.remove('is-visible');
      }, 2150);
    }

    // =========================================================================
    // 10. 3D 舞台初始化（WebGL 单例复用 + PMREM + ACES + 实时 FPS 汇报）
    // =========================================================================
    function applyAeroCharacterPortraits() {
      try {
        if (!global.CharacterAppearance) return;
        const roster = global.GLOBAL_CHIBI_ROSTER || [];
        let seats = null;

        if (isAeroMultiplayer && global.MultiplayerApp && MultiplayerApp.getRoom()) {
          const room = MultiplayerApp.getRoom();
          const myPid = MultiplayerApp.getPeerId();
          seats = BASE_PLAYERS.map((color, idx) => {
            const rs = room.seats[idx];
            const ch = (rs && roster.find(c => c.id === rs.charId)) || roster[idx % roster.length];
            const isTempAI = tempAIFactions.has(color) || !!(rs && (rs.disconnected || rs.aiTakeover || rs.aiControlled));
            const isMe = !!(rs && rs.occupied && !rs.isAI && !isTempAI && rs.peerId === myPid);
            const rawNick = (rs && (rs.lastNickname || rs.nickname)) || '';
            const suffix = isTempAI
              ? `(${rawNick || '掉线'}·AI接管)`
              : (isMe ? '(你)' : ((rs && !rs.isAI && rs.occupied) ? `(${rawNick || '玩家'})` : '(AI)'));
            return { color, tag: `${idx + 1}P`, suffix, ch };
          });
        } else {
          const lineup = global.CharacterAppearance.getLineup(4);
          seats = [
            { color: 'blue',   tag: '1P', suffix: '(你)', ch: lineup[0] },
            { color: 'yellow', tag: '2P', suffix: '(AI)', ch: lineup[1] },
            { color: 'purple', tag: '3P', suffix: '(AI)', ch: lineup[2] },
            { color: 'pink',   tag: '4P', suffix: '(AI)', ch: lineup[3] }
          ];
        }

        seats.forEach(s => {
          if (FACTIONS_CONFIG[s.color] && s.ch) {
            FACTIONS_CONFIG[s.color].name = `${s.tag} ${s.ch.name} ${s.suffix}`;
            FACTIONS_CONFIG[s.color].avatar = s.ch.avatar;
            FACTIONS_CONFIG[s.color].characterId = s.ch.id;
          }
          const imgEl = document.getElementById(`hud-portrait-${s.color}`);
          if (imgEl && s.ch) {
            imgEl.src = s.ch.avatar;
            imgEl.alt = `${s.tag} ${s.ch.name}`;
          }
          const lblEl = document.getElementById(`lbl-aero-name-${s.color}`);
          if (lblEl && s.ch) lblEl.innerText = `${s.tag} ${s.ch.name}`;
        });
      } catch (e) {}
    }

    // 主次分离 HUD 动态归位：本机玩家放大固定左下角，其余 3 位对手收窄在左上角
    function syncSeatLayoutDocking() {
      const heroDock = document.getElementById('aero-hero-dock');
      const rivalsStack = document.getElementById('aero-rivals-stack');
      if (!heroDock || !rivalsStack) return;

      const myIdx = Math.max(0, BASE_PLAYERS.indexOf(myAeroColor));
      const heroCard = document.getElementById(`card-player-${myAeroColor}`);
      if (heroCard) {
        heroCard.classList.add('is-hero-seat');
        heroCard.classList.remove('is-rival-seat');
        if (heroCard.parentNode !== heroDock) heroDock.appendChild(heroCard);
      }

      for (let step = 1; step <= 3; step++) {
        const c = BASE_PLAYERS[(myIdx + step) % 4];
        const card = document.getElementById(`card-player-${c}`);
        if (card) {
          card.classList.add('is-rival-seat');
          card.classList.remove('is-hero-seat');
          rivalsStack.appendChild(card);
        }
      }
    }

    function setupProceduralPMREM() {
      if (!renderer || !scene || typeof THREE.PMREMGenerator !== 'function') return;
      try {
        const pmremGen = new THREE.PMREMGenerator(renderer);
        pmremGen.compileEquirectangularShader();
        const envScene = new THREE.Scene();
        envScene.background = new THREE.Color(0x0F1A30);

        const addPanel = (w, h, color, pos, rot) => {
          const m = new THREE.Mesh(
            new THREE.PlaneGeometry(w, h),
            new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })
          );
          m.position.set(pos[0], pos[1], pos[2]);
          if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
          envScene.add(m);
        };

        // 柔和香槟金小柔光顶灯 + 四周冷暖分层轮廓光条（杜绝大面积纯白顶箱把水平金属面洗成灰白！）
        addPanel(7, 7,   0xD9B670, [3.5, 12, 3.5], [Math.PI / 2, 0, 0]);
        addPanel(6, 6,   0x7EAED8, [-4.5, 11.5, -3.5], [Math.PI / 2, 0, 0]);
        addPanel(14, 5,  0x84B6E0, [0, 4.5, 11], [0, Math.PI, 0]);
        addPanel(14, 5,  0xD4A656, [0, 4.5, -11], [0, 0, 0]);
        addPanel(12, 4.5, 0x8B75C9, [-11, 4, 0], [0, Math.PI / 2, 0]);
        addPanel(12, 4.5, 0xCF8AA8, [11, 4, 0], [0, -Math.PI / 2, 0]);
        addPanel(24, 24, 0x16243D, [0, -6, 0], [-Math.PI / 2, 0, 0]);

        const envRT = pmremGen.fromScene(envScene, 0.04);
        if (global.markSharedAsset) global.markSharedAsset(envRT.texture);
        scene.environment = envRT.texture;
        if (global.disposeObject3D) global.disposeObject3D(envScene);
        pmremGen.dispose();
      } catch (e) {}
    }

    let aeroResizeListenerBound = false;
    function init3DStage() {
      const container = document.getElementById('aero-3d-stage');
      if (!container || !global.THREE) return;

      // 单例守卫：复用已存在的 WebGLRenderer 与场景，杜绝 WebGL 上下文泄漏
      if (renderer && scene && camera && boardGroup) {
        if (renderer.domElement && renderer.domElement.parentNode !== container) {
          container.innerHTML = '';
          container.appendChild(renderer.domElement);
        }
        clearMovePreview();
        while (activeFireworkBursts.length > 0) {
          const fb = activeFireworkBursts.pop();
          if (fb && fb.mesh) {
            scene.remove(fb.mesh);
            if (global.disposeObject3D) global.disposeObject3D(fb.mesh);
          }
        }
        BASE_PLAYERS.forEach(color => {
          (birdMeshes[color] || []).forEach(mesh => {
            if (!mesh) return;
            mesh.userData.isMovingAnim = false;
            mesh.scale.set(1, 1, 1);
            mesh.position.y = 0;
            mesh.rotation.set(0, FACTIONS_CONFIG[color].faceRotationY, 0);
          });
        });
        highlightRings.forEach(r => { if (r) r.visible = false; });
        camDynamic.focusX = camDynamic.targetFocusX = 0;
        camDynamic.focusZ = camDynamic.targetFocusZ = 0;
        camDynamic.zoomOffset = camDynamic.targetZoomOffset = 0;
        camDynamic.shakeAmp = 0;

        updateCameraTransform();
        bindAeroQualityListeners();
        syncAeroQualityFromGlobal(true);
        onStageResize();
        applyAeroCharacterPortraits();
        syncSeatLayoutDocking();
        ensureAeroHudButtons();
        start3DRenderLoop();
        return;
      }

      container.innerHTML = '';

      scene = new THREE.Scene();
      const initW = container.clientWidth || global.innerWidth || 1280;
      const initH = container.clientHeight || global.innerHeight || 720;
      camera = new THREE.PerspectiveCamera(42, initW / initH, 0.1, 120);
      updateCameraTransform();

      const initQuality = readGlobalAeroQualityState();
      currentAeroQualityTier = initQuality.tier;
      currentAeroShadowsOverride = initQuality.shadowsOverride;
      const initDpr = global.devicePixelRatio || 1;
      const initPixelRatio = initQuality.tier === 'ultra'
        ? Math.min(initDpr, 1.75)
        : (initQuality.tier === 'balanced' ? Math.min(initDpr, 1.3) : 1.0);
      const initEnableShadow = (initQuality.tier === 'ultra' && initQuality.shadowsOverride !== 'off');

      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
      renderer.setSize(initW, initH);
      renderer.setPixelRatio(initPixelRatio);
      renderer.shadowMap.enabled = initEnableShadow;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.04;
      if (THREE.sRGBEncoding) renderer.outputEncoding = THREE.sRGBEncoding;
      container.appendChild(renderer.domElement);

      // 接入 PMREMGenerator 程序化环境反射
      setupProceduralPMREM();

      raycaster = new THREE.Raycaster();
      pointerVec = new THREE.Vector2();

      // 三点光 + 强背光 Rim Light + 紫金微光点缀（白昼克制过曝，保持宝石棋盘浓郁鲜艳）
      hemiLight = new THREE.HemisphereLight(0xDFF2FF, 0x334E68, 0.72);
      scene.add(hemiLight);

      sunLight = new THREE.DirectionalLight(0xFFF6D9, 1.08);
      sunLight.position.set(6.5, 14.5, 8.2);
      sunLight.castShadow = initEnableShadow;
      sunLight.shadow.mapSize.width = 1024;
      sunLight.shadow.mapSize.height = 1024;
      sunLight.shadow.camera.near = 2;
      sunLight.shadow.camera.far = 36;
      sunLight.shadow.bias = -0.0004;
      const d = 9.5;
      sunLight.shadow.camera.left = -d;
      sunLight.shadow.camera.right = d;
      sunLight.shadow.camera.top = d;
      sunLight.shadow.camera.bottom = -d;
      scene.add(sunLight);

      // 强背光 Rim Light（勾勒所有棋子与 3P 紫鸦立体边缘）
      rimLight = new THREE.DirectionalLight(0xBAE6FD, 0.58);
      rimLight.position.set(-8.5, 7.2, -9.2);
      scene.add(rimLight);

      // 极夜专属紫金点缀微光
      moonAccentLight = new THREE.PointLight(0xC084FC, 0.0, 26);
      moonAccentLight.position.set(0, 6.5, 0);
      scene.add(moonAccentLight);

      boardGroup = new THREE.Group();
      scene.add(boardGroup);

      // 1) 纯 GPU ShaderMaterial 昼夜双态棋盘底板
      boardBackdropMat = createDayNightBackdropMaterial();
      const edgeMat = new THREE.MeshStandardMaterial({ color: 0x162238, roughness: 0.44, metalness: 0.36 });
      const plaqueGeo = new THREE.BoxGeometry(BOARD_WORLD_SIZE, 0.36, BOARD_WORLD_SIZE);
      const plaqueMesh = new THREE.Mesh(plaqueGeo, [edgeMat, edgeMat, boardBackdropMat, edgeMat, edgeMat, edgeMat]);
      plaqueMesh.position.y = -0.18;
      plaqueMesh.receiveShadow = initEnableShadow;
      plaqueMesh.userData.canReceiveShadow = true;
      plaqueMesh.matrixAutoUpdate = false;
      plaqueMesh.updateMatrix();
      boardGroup.add(plaqueMesh);

      // 2) 高饱和宝石珐琅十字棋道层（压低泛白反射与过曝，让四色在白昼与极夜下均浓郁鲜艳）
      const boardTex = generateBoardCanvasTexture();
      tilesOverlayMat = new THREE.MeshStandardMaterial({
        map: boardTex,
        color: 0xB8B8B8,
        transparent: true,
        alphaTest: 0.04,
        roughness: 0.68,
        metalness: 0.03,
        envMapIntensity: 0.14,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2
      });
      const tilesGeo = new THREE.PlaneGeometry(BOARD_WORLD_SIZE, BOARD_WORLD_SIZE);
      const tilesMesh = new THREE.Mesh(tilesGeo, tilesOverlayMat);
      tilesMesh.rotation.x = -Math.PI / 2;
      tilesMesh.position.y = 0.006;
      tilesMesh.receiveShadow = initEnableShadow;
      tilesMesh.userData.canReceiveShadow = true;
      tilesMesh.matrixAutoUpdate = false;
      tilesMesh.updateMatrix();
      boardGroup.add(tilesMesh);

      // 3) 外围暗金倒角立体底座边框（挂载到独立 Group，支持 board_frame.glb 自动替换）
      boardFrameGroup = new THREE.Group();
      boardFrameGroup.add(buildProceduralBoardFrame());
      boardGroup.add(boardFrameGroup);

      // 4) 76 枚 3D 鎏金微凸踏步圆环（1 DrawCall InstancedMesh，静止冻结矩阵）
      const stepRingsInst = buildInstancedStepRings();
      stepRingsInst.receiveShadow = initEnableShadow;
      stepRingsInst.userData.canReceiveShadow = true;
      stepRingsInst.matrixAutoUpdate = false;
      stepRingsInst.updateMatrix();
      boardGroup.add(stepRingsInst);

      // 5) 四角停机坪 3D 立体发光圆台底座（静止冻结矩阵）
      const cornerPodiums = buildCornerHangarPodiums();
      cornerPodiums.traverse(n => {
        if (n.isMesh) {
          n.castShadow = false;
          n.receiveShadow = false;
        }
        n.matrixAutoUpdate = false;
        n.updateMatrix();
      });
      boardGroup.add(cornerPodiums);

      // 6) 中央终点旋转 3D 鎏金星冠微缩雕塑（支持 center_crown.glb 自动替换）
      centerCrownGroup = new THREE.Group();
      centerCrownGroup.add(buildProceduralCenterCrown());
      crownCrystalMesh = centerCrownGroup.getObjectByName('aeroCrownCrystal') || null;
      boardGroup.add(centerCrownGroup);

      // 7) 发光弧线落点预览容器
      previewGroup = new THREE.Group();
      boardGroup.add(previewGroup);

      // 8) 构建全部 16 个 3D 灵禽棋子实体 + 12 三角面轻量隐形碰撞代理 + 2 三角面落地接触柔影
      hitProxyMeshes.length = 0;
      const hitProxyRes = getSharedHitProxyResources();
      BASE_PLAYERS.forEach(color => {
        birdMeshes[color] = [];
        hitProxyMeshesByColor[color] = [];
        contactShadowMeshes[color] = [];
        for (let i = 0; i < 4; i++) {
          const mesh = createBird3DModel(color);
          mesh.userData = { color, index: i, isMovingAnim: false };
          mesh.rotation.y = FACTIONS_CONFIG[color].faceRotationY;

          // 挂载 12 三角面不可见射线碰撞盒（彻底隔离 157 万面高模，鼠标移动/点击 0 卡顿）
          const hitProxy = new THREE.Mesh(hitProxyRes.geo, hitProxyRes.mat);
          hitProxy.position.y = 0.68;
          hitProxy.name = 'aeroHitProxy';
          hitProxy.castShadow = false;
          hitProxy.receiveShadow = false;
          hitProxy.matrixAutoUpdate = false;
          hitProxy.updateMatrix();
          hitProxy.userData = { color, index: i, isHitProxy: true };
          mesh.add(hitProxy);
          hitProxyMeshes.push(hitProxy);
          hitProxyMeshesByColor[color].push(hitProxy);

          // 脚底共享 2 三角面径向渐变接触柔影（贴盘落地，随起跳动态缩放）
          const cShadow = createPieceContactShadow();
          boardGroup.add(cShadow);
          contactShadowMeshes[color].push(cShadow);
          mesh.userData.contactShadow = cShadow;

          boardGroup.add(mesh);
          birdMeshes[color].push(mesh);
        }
      });

      // 9) 脚底脉冲高亮光环池（指示当前玩家可点击出战的棋子）
      highlightRings = [];
      for (let i = 0; i < 4; i++) {
        const rGeo = new THREE.RingGeometry(0.47, 0.60, 32);
        const rMat = new THREE.MeshBasicMaterial({ color: 0xFDE047, side: THREE.DoubleSide, transparent: true, opacity: 0.90 });
        const ring = new THREE.Mesh(rGeo, rMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.035;
        ring.visible = false;
        boardGroup.add(ring);
        highlightRings.push(ring);
      }

      // 绑定 3D 交互：左键拖拽旋转观察 / 悬停落点弧线预览 / 单击拾取棋子
      container.onpointerdown = (e) => {
        isDraggingCam = false;
        dragStart = { x: e.clientX, y: e.clientY };
      };
      container.onpointermove = (e) => {
        if (e.buttons === 1) {
          const dx = e.clientX - dragStart.x;
          const dy = e.clientY - dragStart.y;
          if (Math.hypot(dx, dy) > 4) isDraggingCam = true;
          if (isDraggingCam && !isTopDownCamera) {
            camYaw -= dx * 0.0055;
            camPitch = Math.max(0.42, Math.min(1.38, camPitch + dy * 0.0045));
            dragStart = { x: e.clientX, y: e.clientY };
            updateCameraTransform();
          }
        } else {
          handle3DHover(e);
        }
      };
      container.onpointerleave = () => {
        if (hoveredPieceKey) clearMovePreview();
      };
      container.onpointerup = (e) => {
        if (!isDraggingCam) {
          handle3DClick(e);
        }
        isDraggingCam = false;
      };

      if (!aeroResizeListenerBound) {
        aeroResizeListenerBound = true;
        global.addEventListener('resize', onStageResize);
      }

      bindAeroQualityListeners();
      applyAeroCharacterPortraits();
      syncSeatLayoutDocking();
      ensureAeroHudButtons();
      buildLakeFireflies();
      probeAndHotSwapExternalAssets(false);
      start3DRenderLoop();
    }

    function toggleCameraMode() {
      safePlaySound('click');
      isTopDownCamera = !isTopDownCamera;
      const lbl = document.getElementById('lbl-cam-mode');
      if (lbl) {
        lbl.innerText = isTopDownCamera ? '垂直俯视' : '3D立体';
      } else {
        const btn = document.getElementById('btn-cam-mode');
        if (btn) btn.innerText = isTopDownCamera ? '视角: 垂直俯视' : '视角: 3D立体';
      }
      updateCameraTransform();
    }

    function onStageResize() {
      const container = document.getElementById('aero-3d-stage');
      if (!container || !renderer || !camera) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    }

    function handle3DClick(e) {
      if (!raycaster || !camera || !boardGroup || !renderer) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointerVec.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerVec.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointerVec, camera);
      // 零 CPU 卡顿：仅对 16 个 12 三角面隐形碰撞代理做非递归射线检测（192 面 vs 原 177 万面）
      const intersects = raycaster.intersectObjects(hitProxyMeshes, false);
      for (const hit of intersects) {
        const ud = hit.object && hit.object.userData;
        if (ud && ud.color !== undefined) {
          on3DBirdClicked(ud.color, ud.index);
          break;
        }
      }
    }

    // 湖畔萤火虫/微光尘粒生成器（同时兼容五子棋模块调用）
    function buildLakeFireflies(hostId = 'aero-ambient-fireflies') {
      const host = document.getElementById(hostId);
      if (!host) return;
      host.innerHTML = '';
      for (let i = 0; i < 20; i++) {
        const f = document.createElement('div');
        f.className = 'firefly-dot';
        const sz = Math.random() * 5.5 + 3.5;
        f.style.width = `${sz}px`;
        f.style.height = `${sz}px`;
        f.style.left = `${Math.random() * 100}%`;
        f.style.top = `${22 + Math.random() * 74}%`;
        f.style.animationDelay = `${Math.random() * 4.5}s`;
        f.style.animationDuration = `${3.5 + Math.random() * 3.5}s`;
        host.appendChild(f);
      }
    }

    // =========================================================================
    // 11. 3D 踩踏爆炸烟花粒子系统（同时导出供五子棋复用，零共享资产泄漏）
    // =========================================================================
    const activeFireworkBursts = [];

    function spawnFireworksInto(targetScene, burstsArr, wx, wz, hexA, hexB, opts = {}) {
      if (!targetScene || !global.THREE) return;
      const starCount = opts.starCount || 44;
      const aerialCount = opts.aerialCount || 34;
      const aerialHeight = opts.aerialHeight || 1.85;
      const secondWaveDelayMs = opts.secondWaveDelayMs ?? 160;
      const palette = [
        hexA || 0x38BDF8,
        hexB || 0xF45B9A,
        0xFDE047,
        0xFB923C,
        0xFFFFFF
      ];

      const ringGeo = new THREE.RingGeometry(0.18, 0.40, 32);
      const ringMat = new THREE.MeshBasicMaterial({ color: 0xFDE047, side: THREE.DoubleSide, transparent: true, opacity: 0.95 });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.rotation.x = -Math.PI / 2;
      ringMesh.position.set(wx, opts.baseY || 0.08, wz);
      targetScene.add(ringMesh);
      burstsArr.push({ type: 'ring', mesh: ringMesh, mat: ringMat, life: 0, maxLife: 0.55 });

      const flashGeo = new THREE.SphereGeometry(0.36, 16, 16);
      const flashMat = new THREE.MeshBasicMaterial({ color: 0xFEF08A, transparent: true, opacity: 0.95 });
      const flashMesh = new THREE.Mesh(flashGeo, flashMat);
      flashMesh.position.set(wx, 0.45, wz);
      targetScene.add(flashMesh);
      burstsArr.push({ type: 'flash', mesh: flashMesh, mat: flashMat, life: 0, maxLife: 0.25 });

      if (!global.__zllSharedFireworkSparkGeo) {
        const g = new THREE.SphereGeometry(0.075, 8, 8);
        global.__zllSharedFireworkSparkGeo = global.markSharedAsset ? global.markSharedAsset(g) : g;
      }
      const sparkGeo = global.__zllSharedFireworkSparkGeo;
      for (let i = 0; i < starCount; i++) {
        const mat = new THREE.MeshBasicMaterial({ color: palette[i % palette.length], transparent: true, opacity: 1 });
        const sp = new THREE.Mesh(sparkGeo, mat);
        sp.position.set(wx, 0.42, wz);
        const ang = (i / starCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.3;
        const spd = 2.4 + Math.random() * 4.4;
        const vy = 4.2 + Math.random() * 5.8;
        targetScene.add(sp);
        burstsArr.push({
          type: 'spark', mesh: sp, mat,
          vx: Math.cos(ang) * spd, vy, vz: Math.sin(ang) * spd,
          gravity: -13.5, life: 0, maxLife: 0.65 + Math.random() * 0.45
        });
      }

      if (aerialCount > 0) {
        const isAeroScene = (targetScene === scene);
        const fxGen = isAeroScene ? matchGen : 0;
        setTimeout(() => {
          if (!targetScene || (isAeroScene && fxGen !== matchGen)) return;
          if (!global.__zllSharedFireworkAerialGeo) {
            const g2 = new THREE.OctahedronGeometry(0.09, 0);
            global.__zllSharedFireworkAerialGeo = global.markSharedAsset ? global.markSharedAsset(g2) : g2;
          }
          const aerialGeo = global.__zllSharedFireworkAerialGeo;
          for (let i = 0; i < aerialCount; i++) {
            const mat = new THREE.MeshBasicMaterial({ color: palette[(i + 2) % palette.length], transparent: true, opacity: 1 });
            const sp = new THREE.Mesh(aerialGeo, mat);
            sp.position.set(wx, aerialHeight, wz);
            const phi = Math.acos(2 * Math.random() - 1);
            const theta = Math.random() * Math.PI * 2;
            const spd = 2.8 + Math.random() * 3.8;
            targetScene.add(sp);
            burstsArr.push({
              type: 'spark', mesh: sp, mat,
              vx: Math.sin(phi) * Math.cos(theta) * spd,
              vy: Math.cos(phi) * spd + 1.8,
              vz: Math.sin(phi) * Math.sin(theta) * spd,
              gravity: -9.5, life: 0, maxLife: 0.75 + Math.random() * 0.45
            });
          }
        }, secondWaveDelayMs);
      }
    }

    function updateFireworkBursts(targetScene, burstsArr, dt) {
      for (let i = burstsArr.length - 1; i >= 0; i--) {
        const p = burstsArr[i];
        p.life += dt;
        const prog = Math.min(1, p.life / p.maxLife);
        if (p.type === 'ring') {
          const s = 1 + prog * 4.8;
          p.mesh.scale.set(s, s, 1);
          p.mat.opacity = (1 - prog) * 0.9;
        } else if (p.type === 'flash') {
          const s = 1 + prog * 2.2;
          p.mesh.scale.set(s, s, s);
          p.mat.opacity = 1 - prog;
        } else if (p.type === 'spark') {
          p.mesh.position.x += p.vx * dt;
          p.mesh.position.y += p.vy * dt;
          p.mesh.position.z += p.vz * dt;
          p.vy += p.gravity * dt;
          if (p.mesh.position.y < 0.05) { p.mesh.position.y = 0.05; p.vy *= -0.35; }
          p.mesh.rotation.x += dt * 7;
          p.mesh.rotation.y += dt * 5;
          const sc = Math.max(0.05, 1 - prog * 0.85);
          p.mesh.scale.set(sc, sc, sc);
          p.mat.opacity = Math.max(0, 1 - Math.pow(prog, 1.6));
        }

        if (p.life >= p.maxLife) {
          if (targetScene) targetScene.remove(p.mesh);
          if (global.disposeObject3D) global.disposeObject3D(p.mesh);
          else if (p.mat && p.mat.dispose) p.mat.dispose();
          burstsArr.splice(i, 1);
        }
      }
    }

    function spawnStompFireworks(wx, wz, attackerColor, victimColor) {
      spawnFireworksInto(
        scene,
        activeFireworkBursts,
        wx,
        wz,
        COLOR_MAP[attackerColor]?.hex || 0x38BDF8,
        COLOR_MAP[victimColor]?.hex || 0xF45B9A
      );
    }

    // =========================================================================
    // 12. 实时渲染循环（隐藏停循环 + 昼夜平滑着色 + 中央星冠自转 + FPS 汇报）
    // =========================================================================
    let renderLoopActive = false;
    let renderRafId = null;
    let renderLoopObserversBound = false;
    let lastTickNow = performance.now();
    let fpsFrames = 0;
    let fpsLastSample = performance.now();

    function stop3DRenderLoop() {
      if (renderRafId !== null) {
        cancelAnimationFrame(renderRafId);
        renderRafId = null;
      }
      renderLoopActive = false;
    }

    function bindRenderLoopLifecycleObservers() {
      if (renderLoopObserversBound) return;
      renderLoopObserversBound = true;
      const syncLoopVisibility = () => {
        const aeroView = document.getElementById('view-game-aero');
        if (!aeroView || aeroView.classList.contains('hidden') || document.hidden) {
          stop3DRenderLoop();
        } else if (renderer && scene && camera) {
          start3DRenderLoop();
        }
      };
      document.addEventListener('visibilitychange', syncLoopVisibility);
      const aeroView = document.getElementById('view-game-aero');
      if (aeroView && typeof MutationObserver === 'function') {
        const obs = new MutationObserver(syncLoopVisibility);
        obs.observe(aeroView, { attributes: true, attributeFilter: ['class'] });
      }
    }

    function reportAeroFrameFps(nowMs) {
      if (typeof global.__zllReportFrame === 'function') {
        global.__zllReportFrame();
        return;
      }
      fpsFrames++;
      if (nowMs - fpsLastSample >= 500) {
        const elapsed = nowMs - fpsLastSample;
        const fps = Math.round((fpsFrames * 1000) / Math.max(1, elapsed));
        const ms = (elapsed / Math.max(1, fpsFrames)).toFixed(1);
        const valEl = document.getElementById('zll-fps-val');
        const msEl = document.getElementById('zll-fps-ms');
        const dotEl = document.getElementById('zll-fps-dot');
        if (valEl) valEl.textContent = fps + ' FPS';
        if (msEl) msEl.textContent = '(' + ms + 'ms)';
        if (dotEl) dotEl.style.background = fps >= 45 ? '#22C55E' : (fps >= 28 ? '#F59E0B' : '#EF4444');
        global.__zllLastFps = fps;
        fpsFrames = 0;
        fpsLastSample = nowMs;
      }
    }

    function start3DRenderLoop() {
      bindRenderLoopLifecycleObservers();
      if (renderLoopActive) return;
      const aeroViewInit = document.getElementById('view-game-aero');
      if (!aeroViewInit || aeroViewInit.classList.contains('hidden') || document.hidden) {
        return;
      }
      renderLoopActive = true;
      lastTickNow = performance.now();
      fpsFrames = 0;
      fpsLastSample = performance.now();

      function tick(now) {
        renderRafId = null;
        const aeroView = document.getElementById('view-game-aero');
        if (!aeroView || aeroView.classList.contains('hidden') || document.hidden) {
          renderLoopActive = false;
          lastTickNow = now;
          fpsFrames = 0;
          fpsLastSample = now;
          return;
        }
        renderRafId = requestAnimationFrame(tick);

        const dt = Math.min(0.05, Math.max(0.001, (now - lastTickNow) * 0.001));
        lastTickNow = now;

        // 平滑推进昼夜 Shader 与 360° 天空球过渡（1.1s 丝滑交叉淡入）
        currentDayMix += (targetDayMix - currentDayMix) * Math.min(1, dt * 3.4);
        if (boardBackdropMat) {
          boardBackdropMat.uniforms.uTime.value = now * 0.001;
          boardBackdropMat.uniforms.uDayMix.value = currentDayMix;
        }
        if (skyDomeDay && skyDomeDay.material) skyDomeDay.material.opacity = currentDayMix;
        if (skyDomeNight && skyDomeNight.material) skyDomeNight.material.opacity = 1.0 - currentDayMix;

        // 轻量监听全局画质档位变更（约每 600ms 校验一次兜底，切档秒级生效）
        if (now - lastQualityPollMs >= 600) {
          lastQualityPollMs = now;
          syncAeroQualityFromGlobal(false);
        }

        // 中央 3D 鎏金星冠优雅自转 + 核心棱晶呼吸悬浮
        if (centerCrownGroup) {
          centerCrownGroup.rotation.y += dt * 0.52;
          if (crownCrystalMesh) {
            crownCrystalMesh.position.y = 0.44 + Math.sin(now * 0.0032) * 0.05;
            crownCrystalMesh.rotation.y -= dt * 1.15;
          }
        }

        // 预览星环与光柱脉冲
        if (previewPulseRing) {
          const ps = 1 + Math.sin(now * 0.009) * 0.16;
          previewPulseRing.scale.set(ps, ps, 1);
        }
        if (previewBeaconMesh && previewBeaconMesh.material) {
          previewBeaconMesh.material.opacity = 0.28 + 0.16 * Math.sin(now * 0.008);
        }

        // 更新弹性微运镜与轻震屏
        if (camDynamic.shakeAmp > 0.001 || Math.abs(camDynamic.focusX - camDynamic.targetFocusX) > 0.004 || Math.abs(camDynamic.zoomOffset - camDynamic.targetZoomOffset) > 0.004 || now <= camDynamic.holdUntilMs) {
          updateCameraTransform(now, dt);
        }

        // 更新烟花粒子
        updateFireworkBursts(scene, activeFireworkBursts, dt);

        // 棋子待机呼吸、可选弹跳与悬停弹性放大
        const t = now * 0.004;
        const curPlayerColor = players[activePlayerIdx];
        let ringSlot = 0;

        BASE_PLAYERS.forEach(c => {
          (birdMeshes[c] || []).forEach((mesh, idx) => {
            const piece = gameState[c][idx];
            if (!mesh || !piece) return;

            const canPick = waitingForPlayerChoice && !isMatchPaused && c === curPlayerColor && isHumanActiveTurn(c) && isPieceEligibleForMove(piece, lastDiceValue);
            const isHovered = hoveredPieceKey === `${c}:${idx}`;

            if (canPick && ringSlot < 4) {
              const ring = highlightRings[ringSlot++];
              ring.visible = true;
              ring.position.x = mesh.position.x;
              ring.position.z = mesh.position.z;
              const s = (isHovered ? 1.24 : 1.0) + Math.sin(t * 2.4) * 0.12;
              ring.scale.set(s, s, 1);
            }

            if (mesh.userData.isMovingAnim) {
              updatePieceContactShadow(c, idx, mesh);
              return;
            }

            const baseScale = piece.state === 'done' ? 0.72 : 1.0;
            const targetScale = isHovered ? baseScale * 1.15 : baseScale;
            mesh.scale.x += (targetScale - mesh.scale.x) * Math.min(1, dt * 12);
            mesh.scale.y += (targetScale - mesh.scale.y) * Math.min(1, dt * 12);
            mesh.scale.z += (targetScale - mesh.scale.z) * Math.min(1, dt * 12);

            if (canPick) {
              mesh.position.y = Math.abs(Math.sin(t * 1.9 + idx)) * (isHovered ? 0.34 : 0.22);
            } else if (c === curPlayerColor && piece.state !== 'done') {
              mesh.position.y = Math.sin(t * 1.2 + idx) * 0.03;
            } else {
              mesh.position.y = 0;
            }
            updatePieceContactShadow(c, idx, mesh);
          });
        });

        while (ringSlot < 4) {
          if (highlightRings[ringSlot]) highlightRings[ringSlot].visible = false;
          ringSlot++;
        }

        if (renderer && scene && camera) {
          renderer.render(scene, camera);
          reportAeroFrameFps(now);
        }
      }
      renderRafId = requestAnimationFrame(tick);
    }

    // =========================================================================
    // 13. 完整飞行棋对局状态机与走法规则引擎（100% 兼容原单机 AI 与联机协议）
    // =========================================================================
    let players = [...BASE_PLAYERS];
    let activePlayerIdx = 0;
    let isOpeningRollPhase = false;
    let openingRollState = null;
    let isDayTime = true;
    let currentRound = 1;
    let completedTurns = 0;
    let consecutiveSixes = 0;
    let lastDiceValue = 1;
    let pendingDice = 1;
    let isDiceRolling = false;
    let isAnimatingMove = false;
    let waitingForPlayerChoice = false;
    let isVotePaused = false;
    let isMatchPaused = false;
    let matchEnded = false;
    let firstWinnerVoteShown = false;
    let spectatorFastMode = false;
    let gameSpeedMultiplier = 1; // 常驻 1x / 2x 局内加速
    let finishedOrder = [];
    let activeVoteState = null;
    let isAeroMultiplayer = false;
    let myAeroColor = 'blue';
    let aeroRuleFlags = { dayR: true, dayP: true, nightR: true, nightP: true };
    let aiCallingRoll = false;
    let pausedPendingAction = null;
    let pendingPostRollArgs = null;
    let matchGen = 0;
    const tempAIFactions = new Set();
    const managedTimers = new Map();

    function hasPendingAeroAction(actionName) {
      for (const meta of managedTimers.values()) {
        if (meta && meta.pendingAction === actionName) return true;
      }
      return false;
    }

    function scheduleAeroTimer(fn, delayMs, opts = null) {
      const gen = matchGen;
      const pendingAction = (opts && opts.pendingAction) || null;
      const keepOnPause = !!(opts && opts.keepOnPause);
      const tid = setTimeout(() => {
        managedTimers.delete(tid);
        if (gen !== matchGen) return;
        if (isMatchPaused && !keepOnPause) {
          if (pendingAction && (!pausedPendingAction || pendingAction === 'end_turn')) {
            pausedPendingAction = pendingAction;
          }
          return;
        }
        fn();
      }, delayMs);
      managedTimers.set(tid, { pendingAction, keepOnPause, gen });
      return tid;
    }

    function clearAllAeroTimers(forMatchReset = true) {
      managedTimers.forEach((meta, tid) => {
        if (forMatchReset || !meta || !meta.keepOnPause) {
          if (!forMatchReset && meta && meta.pendingAction) {
            if (!pausedPendingAction || meta.pendingAction === 'end_turn') {
              pausedPendingAction = meta.pendingAction;
            }
          }
          clearTimeout(tid);
          managedTimers.delete(tid);
        }
      });
    }

    function isGlobalMultiplayerPaused() {
      return isMatchPaused || (isAeroMultiplayer && global.MultiplayerApp && typeof global.MultiplayerApp.isMatchPaused === 'function' && !!global.MultiplayerApp.isMatchPaused());
    }

    let aeroToastTimer = null;
    function showAeroToast(msg) {
      let el = document.getElementById('aero-v2-toast');
      if (!el) {
        el = document.createElement('div');
        el.id = 'aero-v2-toast';
        el.style.cssText = 'position:fixed; top:66px; left:50%; transform:translateX(-50%); z-index:99990; background:rgba(9,17,36,0.92); color:#FDE68A; border:1px solid rgba(245,208,122,0.68); border-radius:999px; padding:8px 18px; font-size:12px; font-weight:800; letter-spacing:0.3px; box-shadow:0 12px 30px rgba(2,6,23,0.52); backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); pointer-events:none; opacity:0; transition:opacity 0.22s ease; white-space:nowrap; max-width:90vw; overflow:hidden; text-overflow:ellipsis;';
        document.body.appendChild(el);
      }
      el.innerText = String(msg || '');
      el.style.opacity = '1';
      if (aeroToastTimer) clearTimeout(aeroToastTimer);
      aeroToastTimer = setTimeout(() => {
        el.style.opacity = '0';
      }, 3000);
    }

    function syncAeroHudButtonsVisibility() {
      const pauseBtn = document.getElementById('btn-aero-mp-pause');
      const pauseIco = document.getElementById('ico-aero-mp-pause');
      const pauseLbl = document.getElementById('lbl-aero-mp-pause');
      if (pauseBtn) {
        pauseBtn.classList.toggle('hidden', !isAeroMultiplayer || matchEnded);
        pauseBtn.style.borderColor = isMatchPaused ? 'rgba(251, 191, 36, 0.92)' : '';
        pauseBtn.style.background = isMatchPaused ? 'rgba(217, 119, 6, 0.72)' : '';
      }
      if (pauseIco) pauseIco.innerHTML = isMatchPaused ? SVG_PLAY : SVG_PAUSE;
      if (pauseLbl) pauseLbl.innerText = isMatchPaused ? '恢复' : '暂停';

      const saveBtn = document.getElementById('btn-aero-save');
      if (saveBtn) {
        saveBtn.classList.toggle('hidden', !!matchEnded);
      }
    }

    function ensureAeroHudButtons() {
      const rightGroup = document.querySelector('#aero-top-bar .aero-top-right');
      if (!rightGroup) return;
      const anchor = document.getElementById('btn-ingame-settings') || document.getElementById('aero-turn-chip') || null;

      if (!document.getElementById('btn-aero-save')) {
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.id = 'btn-aero-save';
        saveBtn.className = 'aero-pill-btn aero-btn-save';
        saveBtn.title = '保存当前日夜飞行棋对局进度';
        saveBtn.style.padding = '0 10px';
        saveBtn.style.gap = '5px';
        saveBtn.innerHTML = `${SVG_SAVE}<span>存档</span>`;
        saveBtn.addEventListener('click', () => {
          saveCurrentMatch();
        });
        rightGroup.insertBefore(saveBtn, anchor);
      }

      if (!document.getElementById('btn-aero-mp-pause')) {
        const pauseBtn = document.createElement('button');
        pauseBtn.type = 'button';
        pauseBtn.id = 'btn-aero-mp-pause';
        pauseBtn.className = 'aero-pill-btn aero-btn-pause hidden';
        pauseBtn.title = '联机对局暂停 / 恢复';
        pauseBtn.style.padding = '0 10px';
        pauseBtn.style.gap = '5px';
        pauseBtn.innerHTML = `<span id="ico-aero-mp-pause" style="display:inline-flex;align-items:center;">${SVG_PAUSE}</span><span id="lbl-aero-mp-pause">暂停</span>`;
        pauseBtn.addEventListener('click', () => {
          toggleMultiplayerPause();
        });
        rightGroup.insertBefore(pauseBtn, anchor);
      }

      syncAeroHudButtonsVisibility();
    }

    function toggleMultiplayerPause() {
      if (!isAeroMultiplayer || matchEnded) return;
      safePlaySound('click');
      const nextPaused = !isGlobalMultiplayerPaused();
      if (global.MultiplayerApp && typeof global.MultiplayerApp.requestPause === 'function') {
        global.MultiplayerApp.requestPause(nextPaused, nextPaused ? '飞行棋对局暂停' : '恢复飞行棋对局');
      } else {
        setAeroMatchPaused(nextPaused, nextPaused ? '飞行棋对局暂停' : '恢复飞行棋对局');
      }
    }

    function driveTakeoverChoiceOrRoll(color) {
      if (isMatchPaused || matchEnded || isVotePaused || isOpeningRollPhase) return;
      if (players[activePlayerIdx] !== color || hasSeatFinished(color)) return;
      if (!shouldLocalDriveBot(color)) return;
      if (isDiceRolling || isAnimatingMove) return;

      if (waitingForPlayerChoice) {
        waitingForPlayerChoice = false;
        clearMovePreview();
        const hintBox = document.getElementById('action-hint-box');
        if (hintBox) hintBox.classList.add('hidden');
        const elig = [];
        gameState[color].forEach((b, idx) => {
          if (isPieceEligibleForMove(b, lastDiceValue)) elig.push(idx);
        });
        if (elig.length > 0) {
          const bestIdx = pickBestAeroAIMove(color, pendingDice, elig);
          if (isAeroMultiplayer && global.MultiplayerApp) {
            MultiplayerApp.sendGameCmd('aero', 'pick_piece', { color, idx: bestIdx, steps: pendingDice });
          }
          performPieceAction(color, bestIdx, pendingDice);
        } else {
          scheduleAeroTimer(endTurn, getAeroDelay(420), { pendingAction: 'end_turn' });
        }
      } else {
        aiCallingRoll = true;
        scheduleAeroTimer(playerRollDice, getAeroDelay(480), { pendingAction: 'ai_turn' });
      }
    }

    function setAeroMatchPaused(paused, reason = '', byNickname = '') {
      const nextState = !!paused;
      isMatchPaused = nextState;
      const logEl = document.getElementById('game-event-log');

      if (nextState) {
        clearAllAeroTimers(false);
        aiCallingRoll = false;
        clearMovePreview();
        const who = byNickname ? `【${byNickname}】` : '';
        const msg = `${who}已暂停对局${reason ? '（' + reason + '）' : ''}，等待恢复或掉线玩家重连...`;
        if (logEl) logEl.innerText = `【对局暂停】${msg}`;
        showAeroToast(`对局已暂停${reason ? ' · ' + reason : ''}`);
        updateGameUI();
        return;
      }

      const msg = reason ? `对局已恢复（${reason}），继续当前回合！` : '对局已恢复，继续当前回合！';
      if (logEl) logEl.innerText = `【对局继续】${msg}`;
      showAeroToast('对局已恢复，继续行棋');
      updateGameUI();

      if (matchEnded) return;
      if (pendingPostRollArgs) {
        const args = pendingPostRollArgs;
        pendingPostRollArgs = null;
        processTurnStep(args.dice, args.dnRand, args.forcedAiPick);
        return;
      }
      if (pausedPendingAction === 'end_turn') {
        pausedPendingAction = null;
        scheduleAeroTimer(endTurn, getAeroDelay(320), { pendingAction: 'end_turn' });
        return;
      }
      if (pausedPendingAction === 'ai_bonus_roll' || pausedPendingAction === 'extra_roll') {
        pausedPendingAction = null;
        const curColor = players[activePlayerIdx];
        if (shouldLocalDriveBot(curColor)) {
          aiCallingRoll = true;
          scheduleAeroTimer(playerRollDice, getAeroDelay(520), { pendingAction: 'ai_bonus_roll' });
        }
        return;
      }
      if (pausedPendingAction === 'ai_turn') {
        pausedPendingAction = null;
        const curColor = players[activePlayerIdx];
        if (!isVotePaused && !isDiceRolling && !isAnimatingMove && shouldLocalDriveBot(curColor)) {
          driveTakeoverChoiceOrRoll(curColor);
        }
        return;
      }
      if (isOpeningRollPhase) {
        if (isAeroMultiplayer && global.MultiplayerApp && MultiplayerApp.isHost()) {
          hostCheckAndResolveMultiplayerOpening();
        }
        return;
      }
      if (!isVotePaused && !isDiceRolling && !isAnimatingMove) {
        const curColor = players[activePlayerIdx];
        if (shouldLocalDriveBot(curColor)) {
          driveTakeoverChoiceOrRoll(curColor);
        }
      }
    }

    const seatControllers = {
      blue:   { isLocal: true,  isAI: false, aiTakeover: false, isRemoteHuman: false },
      yellow: { isLocal: false, isAI: true,  aiTakeover: false, isRemoteHuman: false },
      purple: { isLocal: false, isAI: true,  aiTakeover: false, isRemoteHuman: false },
      pink:   { isLocal: false, isAI: true,  aiTakeover: false, isRemoteHuman: false }
    };

    const gameState = {
      blue: [], yellow: [], purple: [], pink: []
    };

    function hasSeatFinished(color) {
      return finishedOrder.includes(color) || (gameState[color] && gameState[color].length === 4 && gameState[color].every(b => b.state === 'done'));
    }

    function isHumanActiveTurn(color) {
      const s = seatControllers[color];
      return !matchEnded && !hasSeatFinished(color) && !tempAIFactions.has(color) && !!s && s.isLocal && !s.isAI && !s.aiTakeover;
    }

    function shouldLocalDriveBot(color) {
      const s = seatControllers[color];
      if (!s || matchEnded || isMatchPaused || hasSeatFinished(color)) return false;
      if (!isAeroMultiplayer) return !isHumanActiveTurn(color);
      const isBotSeat = s.isAI || s.aiTakeover || tempAIFactions.has(color);
      return isBotSeat && global.MultiplayerApp && typeof global.MultiplayerApp.isHost === 'function' && MultiplayerApp.isHost();
    }

    function getAeroDelay(ms) {
      if (spectatorFastMode) return Math.max(45, Math.round(ms * 0.25));
      if (!isAeroMultiplayer && gameSpeedMultiplier === 2) return Math.max(55, Math.round(ms * 0.48));
      return ms;
    }

    function toggleGameSpeed() {
      safePlaySound('click');
      if (isAeroMultiplayer) {
        const logEl = document.getElementById('game-event-log');
        if (logEl) logEl.innerText = '多人联机对局保持同步 1× 节拍，完赛进入观众席后可开启观战快进！';
        return;
      }
      gameSpeedMultiplier = gameSpeedMultiplier === 1 ? 2 : 1;
      updateSpeedButtonUI();
    }

    function updateSpeedButtonUI() {
      const btn = document.getElementById('btn-aero-speed');
      const lbl = document.getElementById('lbl-aero-speed');
      if (btn) btn.classList.toggle('is-fast', !isAeroMultiplayer && gameSpeedMultiplier === 2);
      if (lbl) lbl.innerText = (!isAeroMultiplayer && gameSpeedMultiplier === 2) ? '2× 加速' : '1× 常规';
    }

    function setSeatAITakeover(color, active = true, meta = {}) {
      const s = seatControllers[color];
      if (!s) return;
      if (active) {
        tempAIFactions.add(color);
        s.aiTakeover = true;
        s.isRemoteHuman = false;
        if (meta && meta.nickname) s.nickname = meta.nickname;
      } else {
        tempAIFactions.delete(color);
        s.aiTakeover = false;
        s.isAI = false;
        const myPid = global.MultiplayerApp && typeof global.MultiplayerApp.getPeerId === 'function'
          ? global.MultiplayerApp.getPeerId()
          : '';
        const isMe = (meta && meta.peerId && myPid)
          ? (meta.peerId === myPid)
          : (color === myAeroColor);
        s.isLocal = isMe;
        s.isRemoteHuman = !isMe;
        if (meta && meta.nickname) s.nickname = meta.nickname;
      }
      applyAeroCharacterPortraits();
      updateGameUI();

      const displayNick = (meta && meta.nickname) || s.nickname || FACTIONS_CONFIG[color].name;
      const logEl = document.getElementById('game-event-log');
      if (logEl) {
        if (active) {
          logEl.innerText = meta && meta.isHostMigrated
            ? `【${displayNick}】暂时掉线，已由 AI 临时接管直至重连，主持权已无缝顺位接管！`
            : `【${displayNick}】暂时掉线，已由 AI 临时接管直至重连，对局照常进行！`;
        } else {
          logEl.innerText = `欢迎【${displayNick}】重连归队！已撤销 AI 代管并恢复真人控制！`;
        }
      }
      showAeroToast(active
        ? `${displayNick} 掉线 · AI 临时接管中`
        : `${displayNick} 已重连归队，恢复控制`);

      if (active && !isMatchPaused && !matchEnded) {
        if (isOpeningRollPhase && isAeroMultiplayer && global.MultiplayerApp && MultiplayerApp.isHost()) {
          hostCheckAndResolveMultiplayerOpening();
          return;
        }
        if (isVotePaused && activeVoteState && activeVoteState.votes[color] === null && shouldLocalDriveBot(color)) {
          if (activeVoteState.aiVoteSchedule) {
            activeVoteState.aiVoteSchedule[color] = Math.max(1, (activeVoteState.secondsLeft || 15) - 1);
          }
          scheduleAeroTimer(() => {
            if (!activeVoteState || activeVoteState.votes[color] !== null) return;
            const doneCnt = gameState[color].filter(b => b.state === 'done').length;
            const vote = (doneCnt === 0 && Math.random() < 0.25) ? 'end' : 'continue';
            castEndgameVote(vote, color, false);
          }, 900);
          return;
        }
        if (players[activePlayerIdx] === color && !hasSeatFinished(color) && !isVotePaused) {
          driveTakeoverChoiceOrRoll(color);
        } else if (meta && meta.isHostMigrated && !isVotePaused) {
          const curColor = players[activePlayerIdx];
          if (curColor && shouldLocalDriveBot(curColor)) {
            driveTakeoverChoiceOrRoll(curColor);
          }
        }
      }
    }

    function getPieceTargetWorldPos(color, idx) {
      const piece = gameState[color][idx];
      const fac = FACTIONS_CONFIG[color];
      let gp;

      if (piece.state === 'home') {
        gp = fac.hangars[idx];
      } else if (piece.state === 'ready') {
        gp = fac.readySpot;
      } else if (piece.state === 'active') {
        gp = TRACK_GRID_COORDS[piece.pos];
      } else if (piece.state === 'runway') {
        gp = fac.runway[Math.min(5, piece.pos)];
      } else {
        const offsets = [[-0.28, -0.28], [0.28, -0.28], [-0.28, 0.28], [0.28, 0.28]];
        gp = [fac.runway[5][0] + offsets[idx][0], fac.runway[5][1] + offsets[idx][1]];
      }

      const w = gridToWorld(gp[0], gp[1]);
      // 同格叠机环形微错开防止穿模（runway 严格同阵营过滤；ready 起飞位多机小半径环形错开）
      let offsetX = 0, offsetZ = 0;
      if (piece.state === 'active') {
        let sameCount = 0, myOrder = 0;
        players.forEach(c => {
          gameState[c].forEach((other, oi) => {
            if (other.state === 'active' && other.pos === piece.pos) {
              if (c === color && oi === idx) myOrder = sameCount;
              sameCount++;
            }
          });
        });
        if (sameCount > 1) {
          const ang = (myOrder / sameCount) * Math.PI * 2;
          offsetX = Math.cos(ang) * 0.22;
          offsetZ = Math.sin(ang) * 0.22;
        }
      } else if (piece.state === 'runway') {
        let sameCount = 0, myOrder = 0;
        (gameState[color] || []).forEach((other, oi) => {
          if (other.state === 'runway' && other.pos === piece.pos) {
            if (oi === idx) myOrder = sameCount;
            sameCount++;
          }
        });
        if (sameCount > 1) {
          const ang = (myOrder / sameCount) * Math.PI * 2;
          offsetX = Math.cos(ang) * 0.20;
          offsetZ = Math.sin(ang) * 0.20;
        }
      } else if (piece.state === 'ready') {
        let sameCount = 0, myOrder = 0;
        (gameState[color] || []).forEach((other, oi) => {
          if (other.state === 'ready') {
            if (oi === idx) myOrder = sameCount;
            sameCount++;
          }
        });
        if (sameCount > 1) {
          const ang = (myOrder / sameCount) * Math.PI * 2 + Math.PI / 4;
          offsetX = Math.cos(ang) * 0.20;
          offsetZ = Math.sin(ang) * 0.20;
        }
      }
      return { x: w.x + offsetX, z: w.z + offsetZ };
    }

    function realignSameColorStaggeredPieces(color, excludeIdx = -1) {
      const arr = gameState[color] || [];
      for (let i = 0; i < arr.length; i++) {
        if (i === excludeIdx) continue;
        const p = arr[i];
        const m = birdMeshes[color] && birdMeshes[color][i];
        if (!p || !m || m.userData.isMovingAnim) continue;
        if (p.state === 'ready' || p.state === 'runway' || p.state === 'active') {
          const pos = getPieceTargetWorldPos(color, i);
          m.position.x = pos.x;
          m.position.z = pos.z;
          updatePieceContactShadow(color, i, m);
        }
      }
    }

    function snapAll3DMeeplesImmediately() {
      players.forEach(c => {
        const fac = FACTIONS_CONFIG[c];
        for (let i = 0; i < 4; i++) {
          const mesh = birdMeshes[c][i];
          if (!mesh) continue;
          const piece = gameState[c][i];
          const pos = getPieceTargetWorldPos(c, i);
          mesh.position.set(pos.x, 0, pos.z);
          const sc = piece.state === 'done' ? 0.72 : 1;
          mesh.scale.set(sc, sc, sc);
          if (piece.state === 'home') {
            mesh.rotation.set(0, fac.faceRotationY, 0);
          } else if (piece.state === 'ready') {
            const stPt = TRACK_GRID_COORDS[fac.startTile];
            const stW = gridToWorld(stPt[0], stPt[1]);
            mesh.rotation.set(0, Math.atan2(stW.x - pos.x, stW.z - pos.z), 0);
          } else if (piece.state === 'active') {
            const safePos = ((piece.pos % 52) + 52) % 52;
            const curPt = TRACK_GRID_COORDS[safePos];
            const curW = gridToWorld(curPt[0], curPt[1]);
            let nextW;
            if ((piece.steps || 0) >= 37) {
              nextW = gridToWorld(fac.runway[0][0], fac.runway[0][1]);
            } else {
              const nxtPt = TRACK_GRID_COORDS[(safePos + 1) % 52];
              nextW = gridToWorld(nxtPt[0], nxtPt[1]);
            }
            if (Math.hypot(nextW.x - curW.x, nextW.z - curW.z) > 0.01) {
              mesh.rotation.set(0, Math.atan2(nextW.x - curW.x, nextW.z - curW.z), 0);
            }
          } else if (piece.state === 'runway') {
            const rIdx = Math.max(0, Math.min(5, piece.pos || 0));
            const curPt = fac.runway[rIdx];
            const curW = gridToWorld(curPt[0], curPt[1]);
            const nextW = rIdx < 5
              ? gridToWorld(fac.runway[rIdx + 1][0], fac.runway[rIdx + 1][1])
              : { x: 0, z: 0 };
            if (Math.hypot(nextW.x - curW.x, nextW.z - curW.z) > 0.01) {
              mesh.rotation.set(0, Math.atan2(nextW.x - curW.x, nextW.z - curW.z), 0);
            }
          } else if (piece.state === 'done') {
            mesh.rotation.set(0, Math.atan2(-pos.x, -pos.z), 0);
          }
          updatePieceContactShadow(c, i, mesh);
        }
      });
    }

    function animateHopStep(color, idx, destX, destZ, durationMs = 240, arcHeight = 0.85, expectedGen = matchGen) {
      return new Promise(resolve => {
        const gen = expectedGen;
        if (gen !== matchGen) return resolve(false);
        const mesh = birdMeshes[color] && birdMeshes[color][idx];
        if (!mesh) return resolve(false);
        mesh.userData.isMovingAnim = true;
        const startX = mesh.position.x;
        const startZ = mesh.position.z;
        const startRotY = mesh.rotation.y;

        const dx = destX - startX;
        const dz = destZ - startZ;
        let targetRotY = startRotY;
        if (Math.hypot(dx, dz) > 0.05) {
          targetRotY = Math.atan2(dx, dz);
        }

        const startTime = performance.now();
        const effDur = getAeroDelay(durationMs);
        function frame(now) {
          if (gen !== matchGen) {
            mesh.userData.isMovingAnim = false;
            return resolve(false);
          }
          const p = Math.min(1, (now - startTime) / effDur);
          mesh.position.x = startX + dx * p;
          mesh.position.z = startZ + dz * p;
          mesh.position.y = Math.sin(p * Math.PI) * arcHeight;
          mesh.rotation.y = targetRotY;
          if (p < 1) {
            requestAnimationFrame(frame);
          } else {
            mesh.position.set(destX, 0, destZ);
            mesh.userData.isMovingAnim = false;
            safePlaySound('hop');
            resolve(true);
          }
        }
        requestAnimationFrame(frame);
      });
    }

    // 3D 晶透立方骰子精准旋转设面（不破坏内部 6 面 pip DOM）
    function setCrystalDiceFace(val) {
      const cube = document.getElementById('dice-cube');
      if (!cube) return;
      const clamped = Math.max(1, Math.min(6, parseInt(val, 10) || 6));
      cube.setAttribute('data-face', String(clamped));
    }

    // =========================================================================
    // 14. 启动入口与开局摇骰定序（兼容向导/单机/联机）
    // =========================================================================
    function launchFlightChessGame() {
      isAeroMultiplayer = false;
      hasRestoredSaveRules = false;
      myAeroColor = 'blue';
      localRoundCycleLimit = getEffectiveRoundLimit();
      localTakeoffOption = getEffectiveTakeoff();
      localDayTrigger = getEffectiveDayTrigger();
      localNightTrigger = getEffectiveNightTrigger();

      aeroRuleFlags = {
        dayR: !!document.getElementById('chk-day-reward')?.checked,
        dayP: !!document.getElementById('chk-day-penalty')?.checked,
        nightR: !!document.getElementById('chk-night-reward')?.checked,
        nightP: !!document.getElementById('chk-night-penalty')?.checked
      };

      safePlaySound('open');
      const menuView = document.getElementById('view-menu');
      if (menuView) menuView.classList.add('hidden');
      const gView = document.getElementById('view-game-gomoku');
      if (gView) gView.classList.add('hidden');
      const tView = document.getElementById('view-game-tycoon');
      if (tView) tView.classList.add('hidden');
      const aeroView = document.getElementById('view-game-aero');
      if (aeroView) aeroView.classList.remove('hidden');

      resetGameData();
      init3DStage();
      snapAll3DMeeplesImmediately();
      ensureAeroHudButtons();
      updateGameUI();
      updateTurnAtmosphereVisuals(false);
      startOpeningRollPhase();
    }

    function launchAeroFromWizard() {
      const roundInput = document.getElementById('sel-round-cycle');
      if (roundInput) {
        localRoundCycleLimit = parseInt(roundInput.value, 10) || 4;
        try { global.roundCycleLimit = localRoundCycleLimit; } catch (e) {}
      }
      launchFlightChessGame();
    }

    function launchAeroMultiplayer(room) {
      isAeroMultiplayer = true;
      hasRestoredSaveRules = false;
      gameSpeedMultiplier = 1;
      const rules = (room && room.rules) ? room.rules : {};
      localTakeoffOption = rules.takeoffOption || '5,6';
      localRoundCycleLimit = parseInt(rules.roundCycleLimit, 10) || 4;
      localDayTrigger = parseInt(rules.dayTrig, 10) || 1;
      localNightTrigger = parseInt(rules.nightTrig, 10) || 1;
      try {
        global.takeoffOption = localTakeoffOption;
        global.roundCycleLimit = localRoundCycleLimit;
        global.currentDayTrigger = localDayTrigger;
        global.currentNightTrigger = localNightTrigger;
      } catch (e) {}

      aeroRuleFlags = {
        dayR: rules.dayR !== false,
        dayP: rules.dayP !== false,
        nightR: rules.nightR !== false,
        nightP: rules.nightP !== false
      };

      const myPid = global.MultiplayerApp ? MultiplayerApp.getPeerId() : '';
      const mySeat = (room && Array.isArray(room.seats))
        ? room.seats.find(s => s.occupied && !s.isAI && s.peerId === myPid)
        : null;
      myAeroColor = BASE_PLAYERS[mySeat ? mySeat.seatIdx : 0] || 'blue';

      safePlaySound('open');
      const menuView = document.getElementById('view-menu');
      if (menuView) menuView.classList.add('hidden');
      const gView = document.getElementById('view-game-gomoku');
      if (gView) gView.classList.add('hidden');
      const tView = document.getElementById('view-game-tycoon');
      if (tView) tView.classList.add('hidden');
      const aeroView = document.getElementById('view-game-aero');
      if (aeroView) aeroView.classList.remove('hidden');

      resetGameData(room);
      init3DStage();
      snapAll3DMeeplesImmediately();
      ensureAeroHudButtons();
      updateGameUI();
      updateTurnAtmosphereVisuals(false);
      startOpeningRollPhase();
    }

    function stopOpeningRollTimers() {
      if (openingRollState && openingRollState.timers) {
        openingRollState.timers.forEach(t => { clearTimeout(t); clearInterval(t); });
        openingRollState.timers = [];
      }
    }

    function renderOpeningRollModal() {
      if (!openingRollState) return;
      const st = openingRollState;
      const gridEl = document.getElementById('opening-roll-grid');
      const statusEl = document.getElementById('opening-roll-status');
      const summaryEl = document.getElementById('opening-roll-summary');
      const btnEl = document.getElementById('btn-opening-roll-action');

      if (gridEl) {
        const orderToShow = st.phase === 'done' && st.finalOrder.length === 4 ? st.finalOrder : BASE_PLAYERS;
        const rankTags = ['第1先手', '第2顺位', '第3顺位', '第4顺位'];
        gridEl.innerHTML = orderToShow.map((c, idx) => {
          const fac = FACTIONS_CONFIG[c];
          const pal = COLOR_MAP[c];
          const rolls = st.scores[c] || [];
          const isTied = st.tiedColors.includes(c);
          const lastVal = rolls.length > 0 ? rolls[rolls.length - 1] : null;
          const dieText = lastVal ? String(lastVal) : '?';
          const scoreText = rolls.length === 0
            ? '等待掷骰'
            : (rolls.length === 1 ? `${rolls[0]} 点` : `${rolls[0]} 点 (加赛 ${rolls.slice(1).join(' / ')})`);
          const badge = st.phase === 'done'
            ? `<span style="color:#FDE047;font-weight:900;">${rankTags[idx]}</span>`
            : (isTied ? `<span style="color:#FCA5A5;font-weight:900;">同点待加赛</span>` : `<span style="color:#94A3B8;">${rolls.length ? '已掷' : '未掷'}</span>`);

          return `<div class="aero-open-card ${isTied ? 'is-tied' : ''}" style="border-color:${isTied ? '#F87171' : pal.main};">
            <div style="display:flex;align-items:center;gap:8px;min-width:0;">
              ${fac.avatar ? `<img src="${fac.avatar}" alt="${safeEscapeHtml(fac.name)}" style="width:34px;height:34px;border-radius:9px;object-fit:contain;background:rgba(15,23,42,0.85);border:1.5px solid ${pal.rim};flex-shrink:0;">` : ''}
              <div style="min-width:0;">
                <div style="font-size:12px;font-weight:900;color:${pal.light};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${safeEscapeHtml(fac.name)}</div>
                <div style="font-size:11px;font-weight:700;color:#CBD5E1;margin-top:2px;">${scoreText} · ${badge}</div>
              </div>
            </div>
            <div class="aero-open-die-badge">${dieText}</div>
          </div>`;
        }).join('');
      }

      if (st.phase === 'waiting_human') {
        const myRolled = (st.scores[myAeroColor] || []).length > 0;
        if (isAeroMultiplayer && myRolled) {
          if (statusEl) statusEl.innerText = '你已投出开局骰子，正在等待房间其他玩家完成掷骰定序...';
          if (btnEl) { btnEl.disabled = true; btnEl.style.opacity = '0.6'; btnEl.innerText = '等待其他玩家掷骰...'; }
        } else {
          if (statusEl) statusEl.innerText = `请 ${FACTIONS_CONFIG[myAeroColor].name} 点击掷骰，决定全场出手顺序！`;
          if (summaryEl) summaryEl.classList.add('hidden');
          if (btnEl) { btnEl.disabled = false; btnEl.style.opacity = '1'; btnEl.innerText = '投掷开局骰子 (SPACE)'; }
        }
      } else if (st.phase === 'rolling') {
        if (statusEl) statusEl.innerText = '正在投掷开局先手骰子...';
        if (btnEl) { btnEl.disabled = true; btnEl.style.opacity = '0.6'; btnEl.innerText = '掷骰判定中...'; }
      } else if (st.phase === 'tie_waiting_human') {
        if (statusEl) statusEl.innerText = '你与对手投出相同点数！请点击（或按 SPACE）加赛重掷决定先后！';
        if (summaryEl) summaryEl.classList.add('hidden');
        if (btnEl) { btnEl.disabled = false; btnEl.style.opacity = '1'; btnEl.innerText = '同点加赛重掷 (SPACE)'; }
      } else if (st.phase === 'done') {
        const orderNames = st.finalOrder.map((c, i) => `${i + 1}.${FACTIONS_CONFIG[c].name.split(' ')[1] || c}`).join(' → ');
        if (statusEl) statusEl.innerText = `先手顺序已锁定！由【${FACTIONS_CONFIG[st.finalOrder[0]].name}】率先开局！`;
        if (summaryEl) {
          summaryEl.classList.remove('hidden');
          summaryEl.innerText = `出手顺序：${orderNames}`;
        }
        const rem = typeof st.autoSecondsLeft === 'number' ? st.autoSecondsLeft : 8;
        if (btnEl) { btnEl.disabled = false; btnEl.style.opacity = '1'; btnEl.innerText = `立即开始对局 (${rem}s 后自动开局 / SPACE)`; }
      }
    }

    function compareOpeningScores(a, b, scores) {
      const sa = scores[a] || [];
      const sb = scores[b] || [];
      const len = Math.max(sa.length, sb.length);
      for (let i = 0; i < len; i++) {
        const va = sa[i] || 0;
        const vb = sb[i] || 0;
        if (va !== vb) return vb - va;
      }
      return 0;
    }

    function evaluateOpeningRolls() {
      if (!openingRollState) return;
      const st = openingRollState;
      const sorted = [...BASE_PLAYERS].sort((a, b) => compareOpeningScores(a, b, st.scores));
      const tiedSet = new Set();
      for (let i = 0; i < sorted.length - 1; i++) {
        if (compareOpeningScores(sorted[i], sorted[i + 1], st.scores) === 0) {
          tiedSet.add(sorted[i]);
          tiedSet.add(sorted[i + 1]);
        }
      }

      if (tiedSet.size > 0) {
        st.tiedColors = BASE_PLAYERS.filter(c => tiedSet.has(c));
        if (st.tiedColors.includes('blue')) {
          st.phase = 'tie_waiting_human';
          renderOpeningRollModal();
        } else {
          st.phase = 'rolling';
          renderOpeningRollModal();
          const gen = matchGen;
          const tid = setTimeout(() => {
            if (gen !== matchGen || !openingRollState) return;
            st.tiedColors.forEach(c => st.scores[c].push(Math.floor(Math.random() * 6) + 1));
            safePlaySound('dice');
            evaluateOpeningRolls();
          }, 550);
          st.timers.push(tid);
        }
        return;
      }

      st.tiedColors = [];
      st.finalOrder = sorted;
      st.phase = 'done';
      st.autoSecondsLeft = 8;
      players = [...sorted];
      activePlayerIdx = 0;
      const rankLabels = ['第1先手', '第2顺位', '第3顺位', '第4顺位'];
      players.forEach((c, idx) => {
        const badge = document.getElementById(`seat-order-${c}`);
        if (badge) badge.innerText = rankLabels[idx];
      });
      safePlaySound('open');
      renderOpeningRollModal();
      const gen = matchGen;
      const countdownTid = setInterval(() => {
        if (gen !== matchGen || !isOpeningRollPhase || !openingRollState || openingRollState.phase !== 'done') {
          clearInterval(countdownTid);
          return;
        }
        if (isGlobalMultiplayerPaused()) return;
        openingRollState.autoSecondsLeft--;
        renderOpeningRollModal();
        if (openingRollState.autoSecondsLeft <= 0) {
          clearInterval(countdownTid);
          finishOpeningRollPhase();
        }
      }, 1000);
      st.timers.push(countdownTid);
    }

    function finishOpeningRollPhase() {
      if (!isOpeningRollPhase) return;
      stopOpeningRollTimers();
      isOpeningRollPhase = false;
      const modal = document.getElementById('modal-aero-opening-roll');
      if (modal) modal.classList.add('hidden');
      updateGameUI();
      updateTurnIndicator();

      const firstColor = players[0];
      const orderStr = players.map((c, i) => `${i + 1}.${FACTIONS_CONFIG[c].name}`).join(' → ');
      const logEl = document.getElementById('game-event-log');
      if (logEl) logEl.innerText = `【先手顺序】${orderStr}！请【${FACTIONS_CONFIG[firstColor].name}】率先掷骰！`;

      if (shouldLocalDriveBot(firstColor)) {
        aiCallingRoll = true;
        scheduleAeroTimer(playerRollDice, getAeroDelay(700), { pendingAction: 'ai_turn' });
      }
    }

    function applySyncedOpeningResult(scores, finalOrder) {
      if (!openingRollState) return;
      stopOpeningRollTimers();
      const st = openingRollState;
      st.scores = scores;
      st.tiedColors = [];
      st.finalOrder = finalOrder;
      st.phase = 'done';
      st.autoSecondsLeft = 6;
      players = [...finalOrder];
      activePlayerIdx = 0;
      const rankLabels = ['第1先手', '第2顺位', '第3顺位', '第4顺位'];
      players.forEach((c, idx) => {
        const badge = document.getElementById(`seat-order-${c}`);
        if (badge) badge.innerText = rankLabels[idx];
      });
      safePlaySound('open');
      renderOpeningRollModal();
      const gen = matchGen;
      const countdownTid = setInterval(() => {
        if (gen !== matchGen || !isOpeningRollPhase || !openingRollState || openingRollState.phase !== 'done') {
          clearInterval(countdownTid);
          return;
        }
        if (isGlobalMultiplayerPaused()) return;
        openingRollState.autoSecondsLeft--;
        renderOpeningRollModal();
        if (openingRollState.autoSecondsLeft <= 0) {
          clearInterval(countdownTid);
          finishOpeningRollPhase();
        }
      }, 1000);
      st.timers.push(countdownTid);
    }

    function hostCheckAndResolveMultiplayerOpening() {
      if (!isAeroMultiplayer || !openingRollState || !global.MultiplayerApp || !MultiplayerApp.isHost()) return;
      const st = openingRollState;
      const allHumansRolled = BASE_PLAYERS.every(c => {
        const s = seatControllers[c];
        if (!s || s.isAI || s.aiTakeover || tempAIFactions.has(c)) return true;
        return (st.scores[c] || []).length >= 1;
      });
      if (!allHumansRolled) return;

      BASE_PLAYERS.forEach(c => {
        if (!st.scores[c] || st.scores[c].length === 0) {
          st.scores[c] = [Math.floor(Math.random() * 6) + 1];
        }
      });
      let guard = 0;
      while (guard++ < 20) {
        const sorted = [...BASE_PLAYERS].sort((a, b) => compareOpeningScores(a, b, st.scores));
        const tied = new Set();
        for (let i = 0; i < sorted.length - 1; i++) {
          if (compareOpeningScores(sorted[i], sorted[i + 1], st.scores) === 0) {
            tied.add(sorted[i]);
            tied.add(sorted[i + 1]);
          }
        }
        if (tied.size === 0) {
          MultiplayerApp.sendGameCmd('aero', 'opening_resolved', { scores: st.scores, finalOrder: sorted });
          applySyncedOpeningResult(st.scores, sorted);
          break;
        }
        tied.forEach(c => st.scores[c].push(Math.floor(Math.random() * 6) + 1));
      }
    }

    function handleOpeningRollAction() {
      if (!isOpeningRollPhase || !openingRollState || isGlobalMultiplayerPaused()) return;
      const st = openingRollState;
      if (st.phase === 'done') {
        if (isAeroMultiplayer && global.MultiplayerApp) {
          MultiplayerApp.sendGameCmd('aero', 'opening_finish', {});
        }
        finishOpeningRollPhase();
        return;
      }
      if (isAeroMultiplayer) {
        if ((st.scores[myAeroColor] || []).length > 0) return;
        const myVal = Math.floor(Math.random() * 6) + 1;
        safePlaySound('dice');
        st.scores[myAeroColor] = [myVal];
        renderOpeningRollModal();
        if (global.MultiplayerApp) {
          MultiplayerApp.sendGameCmd('aero', 'opening_roll_one', { color: myAeroColor, val: myVal });
          if (MultiplayerApp.isHost()) {
            hostCheckAndResolveMultiplayerOpening();
          }
        }
        return;
      }
      if (st.phase === 'waiting_human') {
        st.phase = 'rolling';
        safePlaySound('dice');
        st.scores.blue.push(Math.floor(Math.random() * 6) + 1);
        renderOpeningRollModal();

        const gen = matchGen;
        const aiList = ['yellow', 'purple', 'pink'];
        aiList.forEach((c, idx) => {
          const tid = setTimeout(() => {
            if (gen !== matchGen || !openingRollState) return;
            st.scores[c].push(Math.floor(Math.random() * 6) + 1);
            safePlaySound('dice');
            renderOpeningRollModal();
            if (idx === aiList.length - 1) {
              const finTid = setTimeout(() => {
                if (gen !== matchGen || !openingRollState) return;
                evaluateOpeningRolls();
              }, 320);
              st.timers.push(finTid);
            }
          }, 220 * (idx + 1));
          st.timers.push(tid);
        });
      } else if (st.phase === 'tie_waiting_human') {
        st.phase = 'rolling';
        safePlaySound('dice');
        st.tiedColors.forEach(c => st.scores[c].push(Math.floor(Math.random() * 6) + 1));
        renderOpeningRollModal();
        const gen = matchGen;
        const tid = setTimeout(() => {
          if (gen !== matchGen || !openingRollState) return;
          evaluateOpeningRolls();
        }, 360);
        st.timers.push(tid);
      }
    }

    function startOpeningRollPhase() {
      stopOpeningRollTimers();
      isOpeningRollPhase = true;
      openingRollState = {
        phase: 'waiting_human',
        scores: { blue: [], yellow: [], purple: [], pink: [] },
        tiedColors: [],
        finalOrder: [],
        timers: []
      };
      renderOpeningRollModal();
      const modal = document.getElementById('modal-aero-opening-roll');
      if (modal) modal.classList.remove('hidden');
      const logEl = document.getElementById('game-event-log');
      if (logEl) logEl.innerText = '【开局定序】请先摇骰子决定四位玩家的出手顺序（点数越大越先）！';
    }

    function returnToMainMenu() {
      safePlaySound('click');
      ++matchGen;
      if (isAeroMultiplayer && global.MultiplayerApp && MultiplayerApp.getRoom()) {
        MultiplayerApp.leaveCurrentRoom(false);
      }
      isAeroMultiplayer = false;
      hasRestoredSaveRules = false;
      isMatchPaused = false;
      pausedPendingAction = null;
      pendingPostRollArgs = null;
      tempAIFactions.clear();
      clearAllAeroTimers(true);
      stopOpeningRollTimers();
      openingRollState = null;
      isOpeningRollPhase = false;
      clearMovePreview();
      const diceCube = document.getElementById('dice-cube');
      if (diceCube) diceCube.classList.remove('is-rolling', 'animate-dice-roll');
      const openModalEl = document.getElementById('modal-aero-opening-roll');
      if (openModalEl) openModalEl.classList.add('hidden');
      stopEndgameVoteTimer();
      const voteModal = document.getElementById('modal-endgame-vote');
      if (voteModal) voteModal.classList.add('hidden');
      isVotePaused = false;
      matchEnded = true;
      isDiceRolling = false;
      isAnimatingMove = false;
      waitingForPlayerChoice = false;
      aiCallingRoll = false;
      stop3DRenderLoop();
      syncAeroHudButtonsVisibility();
      const aeroView = document.getElementById('view-game-aero');
      if (aeroView) aeroView.classList.add('hidden');
      const gView = document.getElementById('view-game-gomoku');
      if (gView) gView.classList.add('hidden');
      const menuView = document.getElementById('view-menu');
      if (menuView) menuView.classList.remove('hidden');
    }

    function resetGameData(mpRoom = null) {
      ++matchGen;
      clearAllAeroTimers(true);
      stopOpeningRollTimers();
      openingRollState = null;
      isOpeningRollPhase = false;
      clearMovePreview();
      const diceCube = document.getElementById('dice-cube');
      if (diceCube) diceCube.classList.remove('is-rolling', 'animate-dice-roll');
      const openModalEl = document.getElementById('modal-aero-opening-roll');
      if (openModalEl) openModalEl.classList.add('hidden');
      stopEndgameVoteTimer();
      const voteModal = document.getElementById('modal-endgame-vote');
      if (voteModal) voteModal.classList.add('hidden');
      const vicModal = document.getElementById('modal-victory');
      if (vicModal) vicModal.classList.add('hidden');

      players = [...BASE_PLAYERS];
      activePlayerIdx = 0;
      isDayTime = true;
      currentDayMix = 1.0;
      targetDayMix = 1.0;
      currentRound = 1;
      completedTurns = 0;
      consecutiveSixes = 0;
      isDiceRolling = false;
      isAnimatingMove = false;
      waitingForPlayerChoice = false;
      isVotePaused = false;
      isMatchPaused = false;
      pausedPendingAction = null;
      pendingPostRollArgs = null;
      tempAIFactions.clear();
      matchEnded = false;
      firstWinnerVoteShown = false;
      spectatorFastMode = false;
      finishedOrder = [];

      if (mpRoom && Array.isArray(mpRoom.seats)) {
        const myPid = global.MultiplayerApp ? MultiplayerApp.getPeerId() : '';
        BASE_PLAYERS.forEach((c, idx) => {
          const rs = mpRoom.seats[idx];
          const isOfflineAI = !!(rs && (rs.disconnected || rs.aiTakeover || rs.aiControlled));
          if (isOfflineAI) tempAIFactions.add(c);
          const isMe = !!(rs && rs.occupied && !rs.isAI && !isOfflineAI && rs.peerId === myPid);
          const isRemote = !!(rs && rs.occupied && !rs.isAI && !isOfflineAI && rs.peerId !== myPid);
          seatControllers[c] = {
            isLocal: isMe,
            isAI: !rs || (!!rs.isAI && !isOfflineAI),
            aiTakeover: isOfflineAI,
            isRemoteHuman: isRemote,
            nickname: rs ? (rs.lastNickname || rs.nickname) : 'AI'
          };
        });
      } else {
        seatControllers.blue = { isLocal: true, isAI: false, aiTakeover: false, isRemoteHuman: false };
        seatControllers.yellow = { isLocal: false, isAI: true, aiTakeover: false, isRemoteHuman: false };
        seatControllers.purple = { isLocal: false, isAI: true, aiTakeover: false, isRemoteHuman: false };
        seatControllers.pink = { isLocal: false, isAI: true, aiTakeover: false, isRemoteHuman: false };
      }

      applyAeroCharacterPortraits();
      syncSeatLayoutDocking();
      updateSpeedButtonUI();

      players.forEach(p => {
        gameState[p] = [0, 1, 2, 3].map(() => ({ state: 'home', pos: 0, steps: 0 }));
        const ordBadge = document.getElementById(`seat-order-${p}`);
        if (ordBadge) ordBadge.innerText = '';
      });

      const limit = getEffectiveRoundLimit();
      const roundEl = document.getElementById('game-round-counter');
      if (roundEl) roundEl.innerText = `昼夜轮换: 第 1 / ${limit} 大回合`;
      const hintBox = document.getElementById('action-hint-box');
      if (hintBox) hintBox.classList.add('hidden');
      const specBox = document.getElementById('aero-spectator-box');
      if (specBox) specBox.classList.add('hidden');
      const speedBtn = document.getElementById('btn-spectator-speed');
      if (speedBtn) speedBtn.innerText = '观战倍速: 1× (正常)';
      const testVoteBtn = document.getElementById('btn-test-fill-votes');
      if (testVoteBtn) {
        testVoteBtn.classList.add('hidden');
        testVoteBtn.style.display = 'none';
      }
      const diceTxt = document.getElementById('dice-result-text');
      if (diceTxt) diceTxt.innerText = '待命 · 按 SPACE';
      setCrystalDiceFace(6);
      const logEl = document.getElementById('game-event-log');
      if (logEl) logEl.innerText = '【开局就绪】左键拖拽旋转可全角度欣赏星湖 3D 棋盘，请先摇骰定出先手顺序！';
      updateTurnIndicator();
    }

    // =========================================================================
    // 15. 掷骰、AI 决策、行棋动画、连跳捷径与踩踏烟花
    // =========================================================================
    function canTakeoff(dice) {
      const opt = getEffectiveTakeoff();
      if (opt === 'all') return true;
      if (opt === '4,5,6') return dice >= 4;
      if (opt === '5,6') return dice === 5 || dice === 6;
      return dice === 6;
    }

    function isPieceEligibleForMove(piece, dice) {
      if (!piece || piece.state === 'done') return false;
      if (piece.state === 'home') return canTakeoff(dice);
      return true;
    }

    function playerRollDice() {
      if (isGlobalMultiplayerPaused()) {
        aiCallingRoll = false;
        return;
      }
      if (hasPendingAeroAction('end_turn') || pausedPendingAction === 'end_turn') {
        aiCallingRoll = false;
        return;
      }
      if (!aiCallingRoll && waitingForPlayerChoice && !isOpeningRollPhase && !matchEnded && !isVotePaused && !isAnimatingMove) {
        autoPickMove();
        return;
      }
      if (isOpeningRollPhase || matchEnded || isVotePaused || isDiceRolling || isAnimatingMove || waitingForPlayerChoice) return;
      const curColor = players[activePlayerIdx];
      if (hasSeatFinished(curColor)) { endTurn(); return; }
      if (isHumanActiveTurn(curColor) || aiCallingRoll) {
        const diceVal = Math.floor(Math.random() * 6) + 1;
        const dnRand = Math.random() * 100;
        let forcedAiPick = null;
        if (isAeroMultiplayer && !isHumanActiveTurn(curColor)) {
          const useStoredFlags = isAeroMultiplayer || hasRestoredSaveRules;
          const dayREnabled = useStoredFlags ? aeroRuleFlags.dayR : !!document.getElementById('chk-day-reward')?.checked;
          const nightREnabled = useStoredFlags ? aeroRuleFlags.nightR : !!document.getElementById('chk-night-reward')?.checked;
          let simulatedReadyIdx = -1;
          if (!isDayTime && diceVal === getEffectiveNightTrigger() && dnRand < 8 && nightREnabled) {
            simulatedReadyIdx = gameState[curColor].findIndex(b => b.state === 'home');
          }
          const elig = [];
          gameState[curColor].forEach((b, idx) => {
            if (idx === simulatedReadyIdx) {
              elig.push(idx);
            } else if (isPieceEligibleForMove(b, diceVal)) {
              elig.push(idx);
            }
          });
          if (elig.length > 0) {
            const extraPreview = (isDayTime && diceVal === getEffectiveDayTrigger() && dnRand < 8 && dayREnabled) ? 2 : 0;
            forcedAiPick = pickBestAeroAIMove(curColor, diceVal + extraPreview, elig, simulatedReadyIdx);
          }
        }
        if (isAeroMultiplayer && global.MultiplayerApp) {
          MultiplayerApp.sendGameCmd('aero', 'roll', { color: curColor, dice: diceVal, dnRand, forcedAiPick });
        }
        executeDiceRoll(diceVal, dnRand, forcedAiPick);
      }
    }

    function executeDiceRoll(explicitDice = null, explicitDnRand = null, forcedAiPick = null) {
      const gen = matchGen;
      isDiceRolling = true;
      safePlaySound('dice');
      const cube = document.getElementById('dice-cube');
      if (cube) cube.classList.add('is-rolling', 'animate-dice-roll');
      const resTxt = document.getElementById('dice-result-text');
      if (resTxt) resTxt.innerText = '星晶翻滚中...';

      scheduleAeroTimer(() => {
        if (gen !== matchGen) return;
        if (cube) cube.classList.remove('is-rolling', 'animate-dice-roll');
        if (isOpeningRollPhase || matchEnded || isVotePaused || hasSeatFinished(players[activePlayerIdx])) {
          isDiceRolling = false;
          aiCallingRoll = false;
          return;
        }
        lastDiceValue = (typeof explicitDice === 'number') ? explicitDice : (Math.floor(Math.random() * 6) + 1);
        setCrystalDiceFace(lastDiceValue);
        if (resTxt) resTxt.innerText = `掷出了 ${lastDiceValue} 点`;
        isDiceRolling = false;
        aiCallingRoll = false;

        if (isGlobalMultiplayerPaused()) {
          pendingPostRollArgs = { dice: lastDiceValue, dnRand: explicitDnRand, forcedAiPick };
          return;
        }

        processTurnStep(lastDiceValue, explicitDnRand, forcedAiPick);
      }, getAeroDelay(620), { keepOnPause: true });
    }

    function processTurnStep(dice, explicitDnRand = null, forcedAiPick = null) {
      const curColor = players[activePlayerIdx];
      const fac = FACTIONS_CONFIG[curColor];
      let log = `【${fac.name}】掷出了 ${dice} 点！`;

      const dayTrig = getEffectiveDayTrigger();
      const nightTrig = getEffectiveNightTrigger();
      let extraSteps = 0;
      const rand = (typeof explicitDnRand === 'number') ? explicitDnRand : (Math.random() * 100);
      const useStoredFlags = isAeroMultiplayer || hasRestoredSaveRules;
      const dayREnabled = useStoredFlags ? aeroRuleFlags.dayR : !!document.getElementById('chk-day-reward')?.checked;
      const dayPEnabled = useStoredFlags ? aeroRuleFlags.dayP : !!document.getElementById('chk-day-penalty')?.checked;
      const nightREnabled = useStoredFlags ? aeroRuleFlags.nightR : !!document.getElementById('chk-night-reward')?.checked;
      const nightPEnabled = useStoredFlags ? aeroRuleFlags.nightP : !!document.getElementById('chk-night-penalty')?.checked;

      // 日夜奖惩判定（完整保留 8% / 2% 机制）
      if (isDayTime && dice === dayTrig) {
        if (rand < 8 && dayREnabled) {
          extraSteps = 2;
          log += ` 触发白昼【顺风突击】(8%)！额外附赠 +2 步！`;
          showActionBanner('TAILWIND SURGE', '顺风突击 +2！', 'fx-shortcut');
        } else if (rand >= 8 && rand < 10 && dayPEnabled) {
          log += ` 触发白昼【逆风滞留】(2%)，遇强气流本回合原地待命！`;
          const logEl = document.getElementById('game-event-log');
          if (logEl) logEl.innerText = log;
          if (isGlobalMultiplayerPaused()) { pausedPendingAction = 'end_turn'; return; }
          scheduleAeroTimer(endTurn, getAeroDelay(900), { pendingAction: 'end_turn' });
          return;
        }
      } else if (!isDayTime && dice === nightTrig) {
        if (rand < 8 && nightREnabled) {
          const freeHome = gameState[curColor].findIndex(b => b.state === 'home');
          if (freeHome !== -1) {
            gameState[curColor][freeHome].state = 'ready';
            log += ` 触发黑夜【夜袭出动】(8%)！额外无消耗进驻 1 只待飞灵禽！`;
            showActionBanner('NIGHT RAID', '夜袭出动！', 'fx-shortcut');
            snapAll3DMeeplesImmediately();
          }
        } else if (rand >= 8 && rand < 10 && nightPEnabled) {
          const actIdx = gameState[curColor].findIndex(b => b.state === 'active' || b.state === 'runway');
          if (actIdx !== -1) {
            gameState[curColor][actIdx].state = 'home';
            gameState[curColor][actIdx].steps = 0;
            log += ` 触发黑夜【迷航失联】(2%)，在途 1 只灵禽被迫飞返停机坪！`;
            snapAll3DMeeplesImmediately();
            const logEl = document.getElementById('game-event-log');
            if (logEl) logEl.innerText = log;
            if (isGlobalMultiplayerPaused()) { pausedPendingAction = 'end_turn'; return; }
            scheduleAeroTimer(endTurn, getAeroDelay(900), { pendingAction: 'end_turn' });
            return;
          }
        }
      }

      const eligibleIndices = [];
      gameState[curColor].forEach((b, idx) => {
        if (isPieceEligibleForMove(b, dice)) eligibleIndices.push(idx);
      });

      const logEl = document.getElementById('game-event-log');
      if (eligibleIndices.length === 0) {
        log += ` 无可移动棋子，回合移交下家。`;
        if (logEl) logEl.innerText = log;
        if (isGlobalMultiplayerPaused()) { pausedPendingAction = 'end_turn'; return; }
        scheduleAeroTimer(endTurn, getAeroDelay(860), { pendingAction: 'end_turn' });
        return;
      }

      const sCtrl = seatControllers[curColor];
      const isAnyHumanSeat = sCtrl && !sCtrl.isAI && !sCtrl.aiTakeover && !tempAIFactions.has(curColor);

      if (isAnyHumanSeat) {
        if (eligibleIndices.length === 1 && gameState[curColor].filter(b => b.state !== 'home' && b.state !== 'done').length === 0) {
          if (logEl) logEl.innerText = log + ` 满足起飞条件，【${fac.name}】飞出停机坪！`;
          performPieceAction(curColor, eligibleIndices[0], dice + extraSteps);
        } else if (isHumanActiveTurn(curColor)) {
          waitingForPlayerChoice = true;
          pendingDice = dice + extraSteps;
          const hintBox = document.getElementById('action-hint-box');
          if (hintBox) hintBox.classList.remove('hidden');
          if (logEl) logEl.innerText = log + ` 悬停发光灵禽可预览落点弧线，单击棋子或按 SPACE 出战！`;
          updateGameUI();
        } else {
          waitingForPlayerChoice = true;
          pendingDice = dice + extraSteps;
          const hintBox = document.getElementById('action-hint-box');
          if (hintBox) hintBox.classList.add('hidden');
          if (logEl) logEl.innerText = log + ` 等待【${fac.name}】选择要移动的灵禽...`;
        }
      } else {
        const totalSteps = dice + extraSteps;
        const bestIdx = (typeof forcedAiPick === 'number' && eligibleIndices.includes(forcedAiPick))
          ? forcedAiPick
          : pickBestAeroAIMove(curColor, totalSteps, eligibleIndices);
        if (logEl) logEl.innerText = log;
        performPieceAction(curColor, bestIdx, totalSteps);
      }
    }

    function pickBestAeroAIMove(curColor, totalSteps, eligibleIndices, simulatedReadyIdx = -1) {
      const fac = FACTIONS_CONFIG[curColor];
      const hasEnemyAt = (tPos) => players.some(
        p => p !== curColor && gameState[p].some(b => b.state === 'active' && b.pos === tPos)
      );
      const scoreTrackLanding = (tPos, newSteps) => {
        let bonus = 0;
        if (hasEnemyAt(tPos)) bonus += 300;
        if (tPos === fac.shortcutTrigger) {
          bonus += 130;
          if (hasEnemyAt(fac.shortcutDest)) bonus += 280;
        } else if (TILE_CYCLE[tPos % 4] === curColor && newSteps + 4 <= 37) {
          const hopPos = (tPos + 4) % 52;
          bonus += 95;
          if (hasEnemyAt(hopPos)) bonus += 280;
          if (hopPos === fac.shortcutTrigger) bonus += 125;
        }
        return bonus;
      };

      // 严格确定性评分与索引序平局规则（无未同步 Math.random，确保联机双端选子 100% 一致）
      const sortedEligible = [...eligibleIndices].sort((a, b) => a - b);
      let bestIdx = sortedEligible[0];
      let bestScore = -Infinity;
      sortedEligible.forEach(idx => {
        const p = gameState[curColor][idx];
        const effState = (idx === simulatedReadyIdx) ? 'ready' : p.state;
        let score = 0;
        if (effState === 'home') {
          score = 85 - idx * 0.01;
        } else if (effState === 'ready') {
          const landPos = (fac.startTile + totalSteps - 1) % 52;
          score = 65 + totalSteps * 2 + scoreTrackLanding(landPos, totalSteps) - idx * 0.01;
        } else if (effState === 'active') {
          let simState = 'active', simPos = p.pos, simSteps = p.steps, runDir = 1;
          for (let s = 0; s < totalSteps; s++) {
            if (simState === 'active') {
              if (simSteps >= 37) {
                simState = 'runway';
                simPos = 0;
                simSteps++;
                runDir = 1;
              } else {
                simPos = (simPos + 1) % 52;
                simSteps++;
              }
            } else {
              if (simPos === 5) runDir = -1;
              else if (simPos === 0 && runDir === -1) runDir = 1;
              simPos += runDir;
            }
          }
          score = (simState === 'runway'
            ? (simPos === 5 ? 260 : 180 + simPos * 10)
            : (40 + simSteps + scoreTrackLanding(simPos, simSteps))) - idx * 0.01;
        } else if (effState === 'runway') {
          let simPos = p.pos, runDir = 1;
          for (let s = 0; s < totalSteps; s++) {
            if (simPos === 5) runDir = -1;
            else if (simPos === 0 && runDir === -1) runDir = 1;
            simPos += runDir;
          }
          score = (simPos === 5 ? 260 : (160 + simPos * 10 - (simPos < p.pos ? 35 : 0))) - idx * 0.01;
        }
        if (score > bestScore) {
          bestScore = score;
          bestIdx = idx;
        }
      });
      return bestIdx;
    }

    function autoPickMove() {
      if (!waitingForPlayerChoice || isVotePaused || isGlobalMultiplayerPaused() || matchEnded) return;
      const curColor = players[activePlayerIdx];
      if (!isHumanActiveTurn(curColor)) return;
      const eligible = [];
      gameState[curColor].forEach((b, idx) => {
        if (isPieceEligibleForMove(b, lastDiceValue)) eligible.push(idx);
      });
      if (eligible.length > 0) {
        const pick = pickBestAeroAIMove(curColor, pendingDice, eligible);
        on3DBirdClicked(curColor, pick);
      }
    }

    function on3DBirdClicked(color, idx) {
      if (!waitingForPlayerChoice || isVotePaused || isGlobalMultiplayerPaused() || matchEnded || color !== players[activePlayerIdx] || !isHumanActiveTurn(color) || isAnimatingMove) return;
      if (!isPieceEligibleForMove(gameState[color][idx], lastDiceValue)) return;

      waitingForPlayerChoice = false;
      clearMovePreview();
      const hintBox = document.getElementById('action-hint-box');
      if (hintBox) hintBox.classList.add('hidden');
      if (isAeroMultiplayer && global.MultiplayerApp) {
        MultiplayerApp.sendGameCmd('aero', 'pick_piece', { color, idx, steps: pendingDice });
      }
      performPieceAction(color, idx, pendingDice);
    }

    async function performPieceAction(color, idx, steps) {
      const gen = matchGen;
      if (!gameState[color] || !gameState[color][idx]) return;
      isAnimatingMove = true;
      clearMovePreview();
      const piece = gameState[color][idx];
      const fac = FACTIONS_CONFIG[color];
      const logEl = document.getElementById('game-event-log');

      if (piece.state === 'home') {
        piece.state = 'ready';
        piece.steps = 0;
        realignSameColorStaggeredPieces(color, idx);
        const w = getPieceTargetWorldPos(color, idx);
        await animateHopStep(color, idx, w.x, w.z, 340, 1.2, gen);
        if (gen !== matchGen) return;
        updateGameUI();
      } else if (piece.state === 'ready') {
        piece.state = 'active';
        piece.pos = fac.startTile;
        piece.steps = 1;
        realignSameColorStaggeredPieces(color, idx);
        let w = getPieceTargetWorldPos(color, idx);
        await animateHopStep(color, idx, w.x, w.z, 250, 0.9, gen);
        if (gen !== matchGen) return;

        for (let s = 1; s < steps; s++) {
          if (gen !== matchGen) return;
          piece.pos = (piece.pos + 1) % 52;
          piece.steps++;
          w = getPieceTargetWorldPos(color, idx);
          await animateHopStep(color, idx, w.x, w.z, 200, 0.75, gen);
          if (gen !== matchGen) return;
        }

        await checkPostTrackMoves(color, idx, gen);
        if (gen !== matchGen) return;
      } else if (piece.state === 'active') {
        let runDir = 1;
        for (let s = 0; s < steps; s++) {
          if (gen !== matchGen) return;
          if (piece.state === 'active') {
            if (piece.steps >= 37) {
              piece.state = 'runway';
              piece.pos = 0;
              piece.steps++;
              runDir = 1;
            } else {
              piece.pos = (piece.pos + 1) % 52;
              piece.steps++;
            }
          } else if (piece.state === 'runway') {
            if (piece.pos === 5) runDir = -1;
            else if (piece.pos === 0 && runDir === -1) runDir = 1;
            piece.pos += runDir;
          }
          const w = getPieceTargetWorldPos(color, idx);
          await animateHopStep(color, idx, w.x, w.z, 195, 0.75, gen);
          if (gen !== matchGen) return;
        }

        if (piece.state === 'active') {
          await checkPostTrackMoves(color, idx, gen);
          if (gen !== matchGen) return;
        } else if (piece.state === 'runway' && piece.pos === 5) {
          await crownPieceDone(color, idx, gen);
          if (gen !== matchGen) return;
        }
      } else if (piece.state === 'runway') {
        let dir = 1;
        for (let s = 0; s < steps; s++) {
          if (gen !== matchGen) return;
          if (piece.pos === 5) dir = -1;
          else if (piece.pos === 0 && dir === -1) dir = 1;
          piece.pos += dir;
          const w = getPieceTargetWorldPos(color, idx);
          await animateHopStep(color, idx, w.x, w.z, 205, 0.72, gen);
          if (gen !== matchGen) return;
        }
        if (piece.pos === 5) {
          await crownPieceDone(color, idx, gen);
          if (gen !== matchGen) return;
        }
      }

      if (gen !== matchGen) return;
      realignSameColorStaggeredPieces(color, -1);
      isAnimatingMove = false;
      updateGameUI();

      if (gameState[color].every(b => b.state === 'done')) {
        handleAeroPlayerFinished(color);
        return;
      }

      if (lastDiceValue === 6) {
        consecutiveSixes++;
        if (logEl) logEl.innerText = `【${fac.name}】掷出 6 点极佳运气，奖励再掷一次！`;
        if (isGlobalMultiplayerPaused()) {
          pausedPendingAction = 'ai_bonus_roll';
          return;
        }
        if (shouldLocalDriveBot(color)) {
          aiCallingRoll = true;
          scheduleAeroTimer(playerRollDice, getAeroDelay(720), { pendingAction: 'ai_bonus_roll' });
        }
      } else {
        consecutiveSixes = 0;
        if (isGlobalMultiplayerPaused()) {
          pausedPendingAction = 'end_turn';
          return;
        }
        scheduleAeroTimer(endTurn, getAeroDelay(480), { pendingAction: 'end_turn' });
        updateGameUI();
      }
    }

    async function checkPostTrackMoves(color, idx, expectedGen = matchGen) {
      const gen = expectedGen;
      if (gen !== matchGen) return;
      const piece = gameState[color][idx];
      const fac = FACTIONS_CONFIG[color];
      const logEl = document.getElementById('game-event-log');

      await checkAndBumpOpponents(color, idx, piece.pos, gen);
      if (gen !== matchGen) return;

      // 跨道虚线捷径
      if (piece.pos === fac.shortcutTrigger) {
        if (logEl) logEl.innerText = `【${fac.name}】触发星轨飞跃航道！凌空跨越高飞至对岸拐角！`;
        piece.pos = fac.shortcutDest;
        piece.steps += 12;
        const w = getPieceTargetWorldPos(color, idx);
        safePlaySound('open');
        triggerCameraFocusImpulse(w.x, w.z, -2.6, 0.08, 620);
        showActionBanner('STARLIGHT SHORTCUT', '星轨飞跃！', 'fx-shortcut');
        await animateHopStep(color, idx, w.x, w.z, 540, 2.3, gen);
        if (gen !== matchGen) return;
        await checkAndBumpOpponents(color, idx, piece.pos, gen);
        return;
      }

      // 同色格顺风跳跃 +4 格
      const landedColor = TILE_CYCLE[piece.pos % 4];
      if (landedColor === color && piece.steps + 4 <= 37) {
        if (logEl) logEl.innerText = `【${fac.name}】停驻同色格，乘风滑翔前冲 +4 格！`;
        piece.pos = (piece.pos + 4) % 52;
        piece.steps += 4;
        const w = getPieceTargetWorldPos(color, idx);
        safePlaySound('open');
        showActionBanner('RESONANCE BOOST', '顺风滑翔 +4！', 'fx-shortcut');
        await animateHopStep(color, idx, w.x, w.z, 400, 1.65, gen);
        if (gen !== matchGen) return;
        await checkAndBumpOpponents(color, idx, piece.pos, gen);
        if (gen !== matchGen) return;

        // 二段奇袭连跳
        if (piece.pos === fac.shortcutTrigger) {
          if (logEl) logEl.innerText = `二段奇袭连跳！【${fac.name}】触发跨盘星轨直插对岸！`;
          piece.pos = fac.shortcutDest;
          piece.steps += 12;
          const w2 = getPieceTargetWorldPos(color, idx);
          triggerCameraFocusImpulse(w2.x, w2.z, -3.1, 0.12, 680);
          showActionBanner('DOUBLE STARLEAP', '二段星轨飞跃！', 'fx-shortcut');
          await animateHopStep(color, idx, w2.x, w2.z, 540, 2.4, gen);
          if (gen !== matchGen) return;
          await checkAndBumpOpponents(color, idx, piece.pos, gen);
        }
      }
    }

    function animateBoardImpactJolt() {
      if (!boardGroup) return;
      const gen = matchGen;
      const start = performance.now();
      function jolt(now) {
        if (gen !== matchGen) {
          boardGroup.position.y = 0;
          return;
        }
        const p = Math.min(1, (now - start) / 240);
        boardGroup.position.y = -Math.sin(p * Math.PI) * 0.14;
        if (p < 1) requestAnimationFrame(jolt);
        else boardGroup.position.y = 0;
      }
      requestAnimationFrame(jolt);
    }

    function animateStompCrushAndFlyHome(attackerColor, attackerIdx, victimColor, victimIdx, destX, destZ, expectedGen = matchGen) {
      return new Promise(resolve => {
        const gen = expectedGen;
        if (gen !== matchGen) return resolve(false);
        const attackerMesh = birdMeshes[attackerColor]?.[attackerIdx];
        const victimMesh = birdMeshes[victimColor]?.[victimIdx];
        if (!victimMesh) return resolve(false);

        if (attackerMesh) attackerMesh.userData.isMovingAnim = true;
        victimMesh.userData.isMovingAnim = true;

        const impactX = victimMesh.position.x;
        const impactZ = victimMesh.position.z;
        const attStartX = attackerMesh ? attackerMesh.position.x : impactX;
        const attStartZ = attackerMesh ? attackerMesh.position.z : impactZ;
        const settledAtt = getPieceTargetWorldPos(attackerColor, attackerIdx);
        const t0 = performance.now();

        let fxTriggered = false;
        function stageCrush(now) {
          if (gen !== matchGen) {
            victimMesh.userData.isMovingAnim = false;
            if (attackerMesh) attackerMesh.userData.isMovingAnim = false;
            return resolve(false);
          }
          const elapsed = now - t0;
          if (elapsed < 140) {
            const p = elapsed / 140;
            if (attackerMesh) {
              attackerMesh.position.x = attStartX + (settledAtt.x - attStartX) * p;
              attackerMesh.position.z = attStartZ + (settledAtt.z - attStartZ) * p;
              attackerMesh.position.y = Math.sin(p * Math.PI) * 0.82;
              attackerMesh.scale.set(1 - 0.08 * p, 1 + 0.16 * (1 - p), 1 - 0.08 * p);
            }
            requestAnimationFrame(stageCrush);
          } else {
            if (!fxTriggered) {
              fxTriggered = true;
              if (attackerMesh) {
                attackerMesh.position.set(settledAtt.x, 0, settledAtt.z);
                attackerMesh.scale.set(1, 1, 1);
              }
              victimMesh.scale.set(1.55, 0.20, 1.55);
              victimMesh.position.y = 0.02;
              safePlaySound('firework');
              animateBoardImpactJolt();
              triggerCameraFocusImpulse(impactX, impactZ, -3.2, 0.28, 620);
              showActionBanner('IMPACT KNOCKBACK', '踩爆回城！', 'fx-stomp');
              spawnStompFireworks(impactX, impactZ, attackerColor, victimColor);
            }
            if (elapsed < 340) {
              requestAnimationFrame(stageCrush);
            } else {
              const flyStart = performance.now();
              const flyDur = getAeroDelay(600);
              function stageFlyHome(now2) {
                if (gen !== matchGen) {
                  victimMesh.userData.isMovingAnim = false;
                  if (attackerMesh) attackerMesh.userData.isMovingAnim = false;
                  return resolve(false);
                }
                const fp = Math.min(1, (now2 - flyStart) / flyDur);
                const easeOut = 1 - Math.pow(1 - fp, 2);
                victimMesh.position.x = impactX + (destX - impactX) * easeOut;
                victimMesh.position.z = impactZ + (destZ - impactZ) * easeOut;
                victimMesh.position.y = Math.sin(fp * Math.PI) * 3.35;
                const sqRecover = Math.min(1, fp * 3.2);
                victimMesh.scale.set(1.55 - 0.55 * sqRecover, 0.20 + 0.80 * sqRecover, 1.55 - 0.55 * sqRecover);
                victimMesh.rotation.y += 0.34;
                victimMesh.rotation.z = Math.sin(fp * Math.PI * 6) * 0.45 * (1 - fp);

                if (fp < 1) {
                  requestAnimationFrame(stageFlyHome);
                } else {
                  victimMesh.position.set(destX, 0, destZ);
                  victimMesh.scale.set(1, 1, 1);
                  victimMesh.rotation.set(0, FACTIONS_CONFIG[victimColor].faceRotationY, 0);
                  victimMesh.userData.isMovingAnim = false;
                  if (attackerMesh) attackerMesh.userData.isMovingAnim = false;
                  safePlaySound('hop');
                  resolve(true);
                }
              }
              requestAnimationFrame(stageFlyHome);
            }
          }
        }
        requestAnimationFrame(stageCrush);
      });
    }

    async function checkAndBumpOpponents(activeColor, activeIdx, tilePos, expectedGen = matchGen) {
      const gen = expectedGen;
      if (gen !== matchGen) return;
      for (const otherColor of players) {
        if (otherColor === activeColor) continue;
        for (let oi = 0; oi < 4; oi++) {
          if (gen !== matchGen) return;
          const ob = gameState[otherColor][oi];
          if (ob.state === 'active' && ob.pos === tilePos) {
            ob.state = 'home';
            ob.steps = 0;
            const dest = getPieceTargetWorldPos(otherColor, oi);
            const logEl = document.getElementById('game-event-log');
            if (logEl) logEl.innerText += ` 【${FACTIONS_CONFIG[activeColor].name}】凌空踩爆【${FACTIONS_CONFIG[otherColor].name}】，烟花齐放并踹回基地！`;
            await animateStompCrushAndFlyHome(activeColor, activeIdx, otherColor, oi, dest.x, dest.z, gen);
            if (gen !== matchGen) return;
          }
        }
      }
    }

    async function crownPieceDone(color, idx, expectedGen = matchGen) {
      const gen = expectedGen;
      if (gen !== matchGen) return;
      gameState[color][idx].state = 'done';
      safePlaySound('victory');
      const w = getPieceTargetWorldPos(color, idx);
      triggerCameraFocusImpulse(0, 0, -3.4, 0.10, 680);
      showActionBanner('ROYAL CORONATION', '凯旋加冕！', 'fx-crown');
      spawnFireworksInto(scene, activeFireworkBursts, 0, 0, COLOR_MAP[color].hex, 0xFDE047, {
        starCount: 30,
        aerialCount: 24,
        aerialHeight: 1.75
      });
      await animateHopStep(color, idx, w.x, w.z, 320, 1.3, gen);
      if (gen !== matchGen) return;
      if (birdMeshes[color][idx]) {
        birdMeshes[color][idx].scale.set(0.72, 0.72, 0.72);
      }
      const logEl = document.getElementById('game-event-log');
      if (logEl) logEl.innerText = `辉煌时刻！【${FACTIONS_CONFIG[color].name}】1 只灵禽抵达中央星冠加冕！`;
    }

    // =========================================================================
    // 16. 终局 15 秒全员投票、完赛观众席、昼夜轮换与 HUD 刷新
    // =========================================================================
    function stopEndgameVoteTimer() {
      if (!activeVoteState) return;
      if (activeVoteState.timerId) clearInterval(activeVoteState.timerId);
      if (activeVoteState.aiTimeouts) activeVoteState.aiTimeouts.forEach(id => clearTimeout(id));
      activeVoteState = null;
    }

    function renderEndgameVoteModal() {
      if (!activeVoteState) return;
      const st = activeVoteState;
      const cdEl = document.getElementById('vote-countdown');
      const barEl = document.getElementById('vote-progress-bar');
      const endEl = document.getElementById('vote-cnt-end');
      const contEl = document.getElementById('vote-cnt-cont');
      const rowEl = document.getElementById('vote-seats-row');

      let endCnt = 0, contCnt = 0;
      players.forEach(c => {
        if (st.votes[c] === 'end') endCnt++;
        else if (st.votes[c] === 'continue') contCnt++;
      });

      if (cdEl) cdEl.innerText = st.secondsLeft;
      if (barEl) barEl.style.width = `${Math.max(0, (st.secondsLeft / 15) * 100)}%`;
      if (endEl) endEl.innerText = endCnt;
      if (contEl) contEl.innerText = contCnt;

      if (rowEl) {
        rowEl.innerHTML = players.map(c => {
          const v = st.votes[c];
          const fac = FACTIONS_CONFIG[c];
          const badgeText = v === 'end' ? '结束对局' : (v === 'continue' ? '继续观战' : '思考中...');
          const bg = v === 'end' ? 'rgba(239, 68, 68, 0.18)' : (v === 'continue' ? 'rgba(16, 185, 129, 0.18)' : 'rgba(148, 163, 184, 0.14)');
          const bd = v === 'end' ? '#F87171' : (v === 'continue' ? '#34D399' : 'rgba(148, 163, 184, 0.35)');
          const clr = v === 'end' ? '#FCA5A5' : (v === 'continue' ? '#6EE7B7' : '#CBD5E1');
          return `<div style="display:flex;align-items:center;justify-content:space-between;padding:7px 10px;border-radius:9px;background:${bg};border:1px solid ${bd};font-size:11px;font-weight:800;">
            <span style="color:#F8FAFC;">${safeEscapeHtml(fac.name)}</span>
            <span style="color:${clr};">${badgeText}</span>
          </div>`;
        }).join('');
      }

      const humanVoted = st.votes[myAeroColor] !== null;
      const btnEnd = document.getElementById('btn-vote-end');
      const btnCont = document.getElementById('btn-vote-cont');
      if (btnEnd) { btnEnd.disabled = humanVoted; btnEnd.style.opacity = humanVoted ? '0.6' : '1'; }
      if (btnCont) { btnCont.disabled = humanVoted; btnCont.style.opacity = humanVoted ? '0.6' : '1'; }
    }

    function checkEndgameVoteThreshold() {
      if (!activeVoteState) return;
      const st = activeVoteState;
      const endCnt = players.filter(c => st.votes[c] === 'end').length;
      const contCnt = players.filter(c => st.votes[c] === 'continue').length;

      if (endCnt >= 3) {
        stopEndgameVoteTimer();
        const modal = document.getElementById('modal-endgame-vote');
        if (modal) modal.classList.add('hidden');
        isVotePaused = false;
        matchEnded = true;
        safePlaySound('victory');
        showAeroFinalLeaderboard(true);
      } else if (contCnt >= 2 && (!isAeroMultiplayer ? st.votes[myAeroColor] !== null : (endCnt + contCnt >= 4 || contCnt >= 2))) {
        stopEndgameVoteTimer();
        const gen = matchGen;
        scheduleAeroTimer(() => {
          if (gen !== matchGen) return;
          closeEndgameVoteModal(false, '反对票已过半（无法凑满 3 票结束），已进入观众席继续观战！');
        }, 700, { keepOnPause: true });
      }
    }

    function castEndgameVote(choice, voterColor = null, fromNet = false) {
      if (!activeVoteState) return;
      if (isGlobalMultiplayerPaused() && !fromNet) return;
      const effColor = voterColor || myAeroColor;
      if (activeVoteState.votes[effColor] !== null) return;
      safePlaySound('click');
      activeVoteState.votes[effColor] = choice;
      if (isAeroMultiplayer && !fromNet && global.MultiplayerApp) {
        MultiplayerApp.sendGameCmd('aero', 'vote', { color: effColor, choice });
      }
      renderEndgameVoteModal();
      checkEndgameVoteThreshold();
    }

    function testSimulateThreeEndVotes() {
      if (!activeVoteState) return;
      safePlaySound('click');
      activeVoteState.votes.blue = 'end';
      let need = 3 - players.filter(c => activeVoteState.votes[c] === 'end').length;
      for (const c of players) {
        if (need <= 0) break;
        if (activeVoteState.votes[c] !== 'end') {
          activeVoteState.votes[c] = 'end';
          need--;
        }
      }
      renderEndgameVoteModal();
      checkEndgameVoteThreshold();
    }

    function closeEndgameVoteModal(manual = false, customLog = null) {
      stopEndgameVoteTimer();
      const modal = document.getElementById('modal-endgame-vote');
      if (modal) modal.classList.add('hidden');
      if (matchEnded) return;
      isVotePaused = false;
      safePlaySound('click');
      const logEl = document.getElementById('game-event-log');
      if (logEl) {
        logEl.innerText = customLog || (manual
          ? '已关闭投票弹窗，进入观众席继续观战其余玩家，直到全部完赛！'
          : '15 秒投票结束（未满 3 票），保留棋局进入观众席继续对战！');
      }
      updateGameUI();
      if (isGlobalMultiplayerPaused()) {
        pausedPendingAction = 'end_turn';
        return;
      }
      scheduleAeroTimer(endTurn, getAeroDelay(420), { pendingAction: 'end_turn' });
    }

    function openEndgameVoteModal(winnerColor) {
      stopEndgameVoteTimer();
      const gen = matchGen;
      isVotePaused = true;
      const aiVoteSchedule = {};
      const aiSeats = players.filter(c => shouldLocalDriveBot(c) && c !== winnerColor);
      aiSeats.forEach((c, i) => {
        aiVoteSchedule[c] = Math.max(1, 14 - i);
      });
      activeVoteState = {
        winnerColor,
        secondsLeft: 15,
        votes: { blue: null, yellow: null, purple: null, pink: null },
        aiVoteSchedule,
        timerId: null,
        aiTimeouts: []
      };
      const titleEl = document.getElementById('vote-modal-title');
      if (titleEl) titleEl.innerText = `【${FACTIONS_CONFIG[winnerColor].name}】率先全员登顶！`;

      renderEndgameVoteModal();
      const modal = document.getElementById('modal-endgame-vote');
      if (modal) modal.classList.remove('hidden');

      activeVoteState.timerId = setInterval(() => {
        if (gen !== matchGen) {
          stopEndgameVoteTimer();
          return;
        }
        if (!activeVoteState) return;
        if (isGlobalMultiplayerPaused()) return; // 联机暂停态彻底冻结 15 秒投票倒计时
        activeVoteState.secondsLeft--;
        players.forEach(c => {
          if (activeVoteState && activeVoteState.votes[c] === null && shouldLocalDriveBot(c) && c !== winnerColor) {
            const trigSec = activeVoteState.aiVoteSchedule[c];
            if (typeof trigSec === 'number' && activeVoteState.secondsLeft <= trigSec) {
              const doneCnt = gameState[c].filter(b => b.state === 'done').length;
              const vote = (doneCnt === 0 && Math.random() < 0.25) ? 'end' : 'continue';
              castEndgameVote(vote, c, false);
            }
          }
        });
        if (!activeVoteState) return;
        renderEndgameVoteModal();
        if (activeVoteState.secondsLeft <= 0) {
          closeEndgameVoteModal(false);
        }
      }, 1000);
    }

    function toggleSpectatorSpeed() {
      safePlaySound('click');
      spectatorFastMode = !spectatorFastMode;
      const btn = document.getElementById('btn-spectator-speed');
      if (btn) btn.innerText = spectatorFastMode ? '观战倍速: 4× (极速快进)' : '观战倍速: 1× (正常)';
    }

    function showAeroFinalLeaderboard(endedByVote = false) {
      const roundText = document.getElementById('game-round-counter')?.innerText || '';
      const remaining = players
        .filter(c => !finishedOrder.includes(c))
        .sort((a, b) => {
          const doneDiff = gameState[b].filter(p => p.state === 'done').length - gameState[a].filter(p => p.state === 'done').length;
          if (doneDiff !== 0) return doneDiff;
          const stepsA = gameState[a].reduce((s, p) => s + (p.steps || 0), 0);
          const stepsB = gameState[b].reduce((s, p) => s + (p.steps || 0), 0);
          return stepsB - stepsA;
        });
      const finalOrder = [...finishedOrder, ...remaining];
      const medals = ['第 1 名 (冠军)', '第 2 名 (亚军)', '第 3 名 (季军)', '第 4 名'];
      const rowsHtml = finalOrder.map((c, i) => {
        const doneCnt = gameState[c].filter(p => p.state === 'done').length;
        const finTag = finishedOrder.includes(c) ? '全部终点' : `${doneCnt}/4 终点`;
        return `<div style="display:flex;justify-content:space-between;padding:4px 0;${i === 0 ? 'color:#B45309;font-weight:900;' : ''}">
          <span>${medals[i]} · ${safeEscapeHtml(FACTIONS_CONFIG[c].name)}</span>
          <span>${finTag}</span>
        </div>`;
      }).join('');

      const champion = finalOrder[0];
      if (typeof global.showVictoryModal === 'function') {
        global.showVictoryModal({
          mode: 'aero',
          icon: '👑',
          title: `【${FACTIONS_CONFIG[champion].name}】夺得本局冠军！`,
          subtitle: endedByVote
            ? `全场投「结束」满 3 票，提前结算最终排行榜！`
            : `四位玩家已全部抵达中央终点，对局圆满收官！`,
          statsHtml: `<div style="text-align:left;">${rowsHtml}</div><div style="margin-top:6px;padding-top:6px;border-top:1px dashed rgba(245,158,11,0.35);font-size:11px;">轮换周期：${roundText}</div>`
        });
      }
    }

    function handleAeroPlayerFinished(color) {
      if (matchEnded || finishedOrder.includes(color)) return;
      const gen = matchGen;
      finishedOrder.push(color);
      const rank = finishedOrder.length;
      const fac = FACTIONS_CONFIG[color];

      safePlaySound('firework');
      spawnFireworksInto(scene, activeFireworkBursts, 0, 0, COLOR_MAP[color].hex, 0xFDE047, {
        starCount: 44,
        aerialCount: 34,
        aerialHeight: 1.9
      });
      safePlaySound('victory');
      updateGameUI();

      const logEl = document.getElementById('game-event-log');
      if (logEl) {
        logEl.innerText = `【${fac.name}】全员会师中央星冠！荣获第 ${rank} 名并进入【观众席】！`;
      }

      if (finishedOrder.length >= players.length) {
        matchEnded = true;
        isVotePaused = false;
        stopEndgameVoteTimer();
        const voteModal = document.getElementById('modal-endgame-vote');
        if (voteModal) voteModal.classList.add('hidden');
        scheduleAeroTimer(() => {
          if (gen !== matchGen) return;
          showAeroFinalLeaderboard(false);
        }, 450, { keepOnPause: true });
        return;
      }

      if (finishedOrder.length === 1 && !firstWinnerVoteShown) {
        firstWinnerVoteShown = true;
        scheduleAeroTimer(() => {
          if (gen !== matchGen || matchEnded) return;
          openEndgameVoteModal(color);
        }, 320, { keepOnPause: true });
        return;
      }

      if (isGlobalMultiplayerPaused()) {
        pausedPendingAction = 'end_turn';
        return;
      }
      scheduleAeroTimer(endTurn, getAeroDelay(650), { pendingAction: 'end_turn' });
    }

    function endTurn() {
      const aeroView = document.getElementById('view-game-aero');
      if (!aeroView || aeroView.classList.contains('hidden')) return;
      if (matchEnded || isVotePaused || isOpeningRollPhase || isGlobalMultiplayerPaused() || finishedOrder.length >= players.length) return;

      completedTurns++;
      consecutiveSixes = 0;

      const prevIdx = activePlayerIdx;
      let nextIdx = prevIdx;
      for (let step = 1; step <= 4; step++) {
        const candidate = (prevIdx + step) % 4;
        if (!hasSeatFinished(players[candidate])) {
          nextIdx = candidate;
          break;
        }
      }
      activePlayerIdx = nextIdx;

      const limit = getEffectiveRoundLimit();
      if (nextIdx <= prevIdx) {
        currentRound++;
        if (currentRound > limit) {
          currentRound = 1;
          isDayTime = !isDayTime;
          safePlaySound('open');
          updateTurnAtmosphereVisuals(true);
        }
        const roundEl = document.getElementById('game-round-counter');
        if (roundEl) roundEl.innerText = `昼夜轮换: 第 ${currentRound} / ${limit} 大回合`;
      }

      updateTurnIndicator();
      updateGameUI();
      const nextColor = players[activePlayerIdx];
      if (shouldLocalDriveBot(nextColor)) {
        aiCallingRoll = true;
        scheduleAeroTimer(playerRollDice, getAeroDelay(720), { pendingAction: 'ai_turn' });
      }
    }

    function toggleDayNight(forceDay = null) {
      isDayTime = typeof forceDay === 'boolean' ? forceDay : !isDayTime;
      safePlaySound('open');
      updateTurnAtmosphereVisuals(true);
    }

    function updateTurnAtmosphereVisuals(withTransitionFX = true) {
      const bgEl = document.getElementById('aero-scenic-bg');
      const vigEl = document.getElementById('aero-scenic-vignette');
      const pillEl = document.getElementById('aero-daynight-pill');
      const iconEl = document.getElementById('game-daynight-icon');
      const statusEl = document.getElementById('game-daynight-status');
      const firefliesEl = document.getElementById('aero-ambient-fireflies');
      const logEl = document.getElementById('game-event-log');

      targetDayMix = isDayTime ? 1.0 : 0.0;
      if (!withTransitionFX) currentDayMix = targetDayMix;

      if (isDayTime) {
        if (bgEl) { bgEl.classList.add('day-atmosphere'); bgEl.classList.remove('night-atmosphere'); }
        if (vigEl) { vigEl.classList.add('day-atmosphere'); vigEl.classList.remove('night-atmosphere'); }
        if (pillEl) { pillEl.classList.add('is-day'); pillEl.classList.remove('is-night'); }
        if (iconEl) iconEl.innerHTML = SVG_SUN;
        if (statusEl) statusEl.innerText = '白昼晴空 · 顺风气流';
        if (firefliesEl) firefliesEl.style.opacity = '0.14';
        if (hemiLight) { hemiLight.color.setHex(0xDFF2FF); hemiLight.groundColor.setHex(0x3B5978); hemiLight.intensity = 0.72; }
        if (sunLight) { sunLight.color.setHex(0xFFF6D9); sunLight.intensity = 1.08; }
        if (rimLight) { rimLight.color.setHex(0xBAE6FD); rimLight.intensity = 0.58; }
        if (moonAccentLight) moonAccentLight.intensity = 0.0;
        if (tilesOverlayMat) { tilesOverlayMat.color.setHex(0xB8B8B8); tilesOverlayMat.envMapIntensity = 0.14; }
        if (withTransitionFX && logEl) logEl.innerText = '【昼夜更替】晴空云海映照星湖！白昼顺风机制激活！';
      } else {
        if (bgEl) { bgEl.classList.add('night-atmosphere'); bgEl.classList.remove('day-atmosphere'); }
        if (vigEl) { vigEl.classList.add('night-atmosphere'); vigEl.classList.remove('day-atmosphere'); }
        if (pillEl) { pillEl.classList.add('is-night'); pillEl.classList.remove('is-day'); }
        if (iconEl) iconEl.innerHTML = SVG_MOON;
        if (statusEl) statusEl.innerText = '极夜星月 · 夜袭迷雾';
        if (firefliesEl) firefliesEl.style.opacity = '1.0';
        if (hemiLight) { hemiLight.color.setHex(0xA5B4FC); hemiLight.groundColor.setHex(0x1E1B4B); hemiLight.intensity = 0.68; }
        if (sunLight) { sunLight.color.setHex(0x93C5FD); sunLight.intensity = 0.88; }
        if (rimLight) { rimLight.color.setHex(0xDDD6FE); rimLight.intensity = 0.82; }
        if (moonAccentLight) moonAccentLight.intensity = 0.72;
        if (tilesOverlayMat) { tilesOverlayMat.color.setHex(0xC8C8C8); tilesOverlayMat.envMapIntensity = 0.18; }
        if (withTransitionFX && logEl) logEl.innerText = '【昼夜更替】星月映水流萤起舞！黑夜夜袭机制激活！';
      }

      if (withTransitionFX) {
        triggerDayNightTransitionFX(isDayTime);
      }
    }

    function updateTurnIndicator() {
      const curColor = players[activePlayerIdx];
      const lbl = document.getElementById('lbl-active-player');
      const chip = document.getElementById('aero-turn-chip');
      const dot = document.getElementById('aero-turn-dot');

      if (lbl) {
        lbl.innerText = hasSeatFinished(myAeroColor) && !matchEnded
          ? `观战中 · 当前: ${FACTIONS_CONFIG[curColor].name}`
          : FACTIONS_CONFIG[curColor].name;
      }
      if (chip) chip.style.backgroundColor = COLOR_MAP[curColor].dark;
      if (dot) {
        dot.style.backgroundColor = COLOR_MAP[curColor].light;
        dot.style.boxShadow = `0 0 10px ${COLOR_MAP[curColor].rim}`;
      }

      players.forEach(c => {
        const card = document.getElementById(`card-player-${c}`);
        if (card) card.classList.toggle('active-turn-card', !matchEnded && c === curColor);
      });
    }

    function updateGameUI() {
      const rankMedals = ['第1名', '第2名', '第3名', '第4名'];
      players.forEach(p => {
        const homeCnt = gameState[p].filter(b => b.state === 'home').length;
        const activeCnt = gameState[p].filter(b => b.state === 'ready' || b.state === 'active' || b.state === 'runway').length;
        const doneCnt = gameState[p].filter(b => b.state === 'done').length;

        const hEl = document.getElementById(`cnt-${p}-home`);
        const aEl = document.getElementById(`cnt-${p}-active`);
        const dEl = document.getElementById(`cnt-${p}-done`);
        if (hEl) hEl.innerText = homeCnt;
        if (aEl) aEl.innerText = activeCnt;
        if (dEl) dEl.innerText = doneCnt;

        // 刷新 4 枚加冕星徽进度点
        const pipsWrap = document.getElementById(`pips-${p}-done`);
        if (pipsWrap) {
          const items = pipsWrap.querySelectorAll('i');
          items.forEach((node, i) => node.classList.toggle('is-lit', i < doneCnt));
        }

        const cardEl = document.getElementById(`card-player-${p}`);
        const isTempAI = tempAIFactions.has(p) || !!seatControllers[p].aiTakeover;
        if (cardEl) {
          if (isTempAI) cardEl.setAttribute('data-ai-takeover', 'true');
          else cardEl.removeAttribute('data-ai-takeover');
        }

        const seatBadge = document.getElementById(`seat-status-${p}`);
        if (seatBadge) {
          const finIdx = finishedOrder.indexOf(p);
          if (finIdx !== -1) {
            seatBadge.innerText = `(${rankMedals[finIdx]}·观众)`;
            seatBadge.style.color = '#FDE047';
          } else if (isTempAI) {
            seatBadge.innerText = '(AI 接管中)';
            seatBadge.style.color = '#FBBF24';
          } else if (seatControllers[p].isLocal) {
            seatBadge.innerText = '(你)';
            seatBadge.style.color = '#7DD3FC';
          } else if (seatControllers[p].isRemoteHuman) {
            seatBadge.innerText = '(联机)';
            seatBadge.style.color = '#38BDF8';
          } else {
            seatBadge.innerText = '(AI)';
            seatBadge.style.color = '#94A3B8';
          }
        }
      });

      const myFinished = hasSeatFinished(myAeroColor);
      const curColor = players[activePlayerIdx];
      const isMyTurnNow = isHumanActiveTurn(curColor);
      const pausedNow = isGlobalMultiplayerPaused();
      const specBox = document.getElementById('aero-spectator-box');
      const specTitle = document.getElementById('spectator-rank-title');
      const rollBtn = document.getElementById('btn-roll-dice');
      const rollShell = document.getElementById('aero-roll-shell');
      const rollTitle = document.getElementById('aero-roll-btn-title');
      const rollSub = document.getElementById('aero-roll-btn-sub');

      if (specBox) specBox.classList.toggle('hidden', !myFinished || matchEnded);
      if (myFinished && specTitle) {
        const rank = finishedOrder.indexOf(myAeroColor) + 1;
        specTitle.innerText = `观众席 · 第 ${rank} 名完赛`;
      }

      const isEndTurnTransition = hasPendingAeroAction('end_turn') || pausedPendingAction === 'end_turn';
      const isLocked = myFinished || matchEnded || isOpeningRollPhase || pausedNow || !isMyTurnNow || isEndTurnTransition;
      if (rollShell) rollShell.classList.toggle('is-locked', isLocked);
      if (rollBtn) rollBtn.disabled = isLocked;

      if (rollTitle && rollSub) {
        if (matchEnded) {
          rollTitle.innerText = '对局结束';
          rollSub.innerText = 'DONE';
        } else if (pausedNow) {
          rollTitle.innerText = '对局暂停';
          rollSub.innerText = 'PAUSED';
        } else if (myFinished) {
          rollTitle.innerText = '观战中';
          rollSub.innerText = 'WATCH';
        } else if (isOpeningRollPhase) {
          rollTitle.innerText = '开局定序';
          rollSub.innerText = 'WAIT';
        } else if (isMyTurnNow) {
          rollTitle.innerText = waitingForPlayerChoice ? '智能走子' : '掷骰行棋';
          rollSub.innerText = 'SPACE';
        } else {
          const curTag = (FACTIONS_CONFIG[curColor]?.name || curColor).split(' ')[0];
          rollTitle.innerText = '等待行动';
          rollSub.innerText = (tempAIFactions.has(curColor) ? curTag + ' AI代管' : curTag + ' 回合');
        }
      } else if (rollBtn) {
        rollBtn.innerText = pausedNow
          ? '对局已暂停'
          : (isMyTurnNow ? '掷骰行棋 (SPACE)' : `等待 ${FACTIONS_CONFIG[curColor].name.split(' ')[0]} 行动...`);
      }

      syncAeroHudButtonsVisibility();
      updateTurnIndicator();
    }

    // =========================================================================
    // 17. 完整存读档引擎 (GameSaveManager) + 快照同步 + 空格快捷键 + 联机协议
    // =========================================================================
    function buildMatchSnapshot() {
      const limit = getEffectiveRoundLimit();
      const curColor = players[activePlayerIdx] || BASE_PLAYERS[0];
      const curSeatNo = Math.max(1, BASE_PLAYERS.indexOf(curColor) + 1);
      const useStoredFlags = isAeroMultiplayer || hasRestoredSaveRules;
      const effectiveRuleFlags = {
        dayR: useStoredFlags ? !!aeroRuleFlags.dayR : !!document.getElementById('chk-day-reward')?.checked,
        dayP: useStoredFlags ? !!aeroRuleFlags.dayP : !!document.getElementById('chk-day-penalty')?.checked,
        nightR: useStoredFlags ? !!aeroRuleFlags.nightR : !!document.getElementById('chk-night-reward')?.checked,
        nightP: useStoredFlags ? !!aeroRuleFlags.nightP : !!document.getElementById('chk-night-penalty')?.checked
      };

      const pieces = {};
      const playerConfigs = {};
      BASE_PLAYERS.forEach((c, idx) => {
        pieces[c] = [0, 1, 2, 3].map(i => {
          const b = (gameState[c] && gameState[c][i]) || { state: 'home', pos: 0, steps: 0 };
          return {
            state: b.state || 'home',
            pos: Number(b.pos) || 0,
            stepCount: Number(b.steps) || 0,
            steps: Number(b.steps) || 0,
            finished: b.state === 'done'
          };
        });
        const fac = FACTIONS_CONFIG[c] || {};
        const sc = seatControllers[c] || {};
        playerConfigs[c] = {
          color: c,
          seatIndex: idx,
          name: fac.name || `${idx + 1}P`,
          avatar: fac.avatar || '',
          characterId: fac.characterId || '',
          isLocal: !!sc.isLocal,
          isAI: !!sc.isAI,
          aiTakeover: !!sc.aiTakeover || tempAIFactions.has(c),
          isRemoteHuman: !!sc.isRemoteHuman,
          nickname: sc.nickname || (fac.name || `${idx + 1}P`),
          tempAI: tempAIFactions.has(c)
        };
      });

      const summary = `第 ${currentRound}/${limit} 大回合 · ${isDayTime ? '白昼晴空' : '极夜星月'} · 轮到 ${curSeatNo}P`;

      return {
        version: 1,
        mode: 'aero',
        savedAt: Date.now(),
        summary,
        pieces,
        turnOrder: [...players],
        currentTurnIndex: activePlayerIdx,
        completedTurns,
        currentRoundCycle: currentRound,
        isDayTime: !!isDayTime,
        consecutiveSixes,
        playerConfigs,
        winners: [...finishedOrder],
        takeoffOption: getEffectiveTakeoff(),
        roundCycleLimit: limit,
        dayTrigger: getEffectiveDayTrigger(),
        nightTrigger: getEffectiveNightTrigger(),
        aeroRuleFlags: effectiveRuleFlags,
        myAeroColor,
        lastDiceValue,
        pendingDice,
        waitingForPlayerChoice: !!waitingForPlayerChoice,
        firstWinnerVoteShown: !!firstWinnerVoteShown,
        matchEnded: !!matchEnded,
        gameSpeedMultiplier,
        spectatorFastMode: !!spectatorFastMode,
        isOpeningRollPhase: !!isOpeningRollPhase,
        openingRollState: (isOpeningRollPhase && openingRollState) ? {
          phase: openingRollState.phase || 'waiting_human',
          scores: {
            blue: Array.isArray(openingRollState.scores?.blue) ? [...openingRollState.scores.blue] : [],
            yellow: Array.isArray(openingRollState.scores?.yellow) ? [...openingRollState.scores.yellow] : [],
            purple: Array.isArray(openingRollState.scores?.purple) ? [...openingRollState.scores.purple] : [],
            pink: Array.isArray(openingRollState.scores?.pink) ? [...openingRollState.scores.pink] : []
          },
          tiedColors: Array.isArray(openingRollState.tiedColors) ? [...openingRollState.tiedColors] : [],
          finalOrder: Array.isArray(openingRollState.finalOrder) ? [...openingRollState.finalOrder] : [],
          autoSecondsLeft: typeof openingRollState.autoSecondsLeft === 'number' ? openingRollState.autoSecondsLeft : undefined
        } : null,
        tempAIFactions: Array.from(tempAIFactions)
      };
    }

    async function saveCurrentMatch() {
      safePlaySound('click');
      if (matchEnded) {
        showAeroToast('当前对局已结束，无法保存进行中存档');
        return { ok: false, reason: 'match_ended' };
      }
      if (isOpeningRollPhase) {
        showAeroToast('请先完成开局摇骰定序后再存档');
        return { ok: false, reason: 'opening_roll' };
      }
      if (isDiceRolling || isAnimatingMove || isVotePaused || hasPendingAeroAction('end_turn')) {
        showAeroToast('请等待当前掷骰/行棋/投票完成后再存档');
        return { ok: false, reason: 'busy_state' };
      }
      const snap = buildMatchSnapshot();
      try {
        if (global.GameSaveManager && typeof global.GameSaveManager.save === 'function') {
          await global.GameSaveManager.save('aero', snap);
        } else {
          localStorage.setItem('ZLL_GAME_SAVE_V1_aero', JSON.stringify(snap));
        }
        const logEl = document.getElementById('game-event-log');
        if (logEl) logEl.innerText = `【对局已存档】${snap.summary}（可随时在主大厅「继续存档对局」无缝续玩）`;
        showAeroToast(`存档成功 · ${snap.summary}`);
        return { ok: true, snapshot: snap };
      } catch (e) {
        showAeroToast('存档写入失败，请检查本地存储权限');
        return { ok: false, error: String(e && e.message ? e.message : e) };
      }
    }

    function applyMatchSnapshot(rawSnapshot, opts = {}) {
      let snap = rawSnapshot;
      if (snap && snap.data && !snap.pieces && snap.data.pieces) {
        snap = snap.data;
      }
      if (!snap || typeof snap !== 'object' || !snap.pieces) {
        showAeroToast('飞行棋存档数据无效，无法恢复对局');
        return false;
      }

      const isMpSync = !!(opts && opts.isMultiplayerSync);
      const prevOpeningRollState = openingRollState;

      ++matchGen;
      clearAllAeroTimers(true);
      stopOpeningRollTimers();
      stopEndgameVoteTimer();
      clearMovePreview();
      const diceCube = document.getElementById('dice-cube');
      if (diceCube) diceCube.classList.remove('is-rolling', 'animate-dice-roll');

      ['modal-aero-opening-roll', 'modal-endgame-vote', 'modal-victory', 'modal-load-save', 'modal-online-lobby', 'modal-lan-lobby', 'modal-multiplayer-room', 'modal-wizard'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.add('hidden');
      });

      ['view-menu', 'view-game-gomoku', 'view-game-tycoon'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.add('hidden');
      });
      const aeroView = document.getElementById('view-game-aero');
      if (aeroView) aeroView.classList.remove('hidden');

      if (!isMpSync) {
        isAeroMultiplayer = false;
        hasRestoredSaveRules = true;
        isMatchPaused = false;
      } else {
        isAeroMultiplayer = true;
        hasRestoredSaveRules = false;
        isMatchPaused = !!(global.MultiplayerApp && typeof global.MultiplayerApp.isMatchPaused === 'function' && global.MultiplayerApp.isMatchPaused());
      }

      // 1) 还原规则参数
      localTakeoffOption = snap.takeoffOption || '5,6';
      localRoundCycleLimit = Math.max(1, parseInt(snap.roundCycleLimit, 10) || 4);
      localDayTrigger = Math.max(1, Math.min(6, parseInt(snap.dayTrigger, 10) || 1));
      localNightTrigger = Math.max(1, Math.min(6, parseInt(snap.nightTrigger, 10) || 1));
      try {
        global.takeoffOption = localTakeoffOption;
        global.roundCycleLimit = localRoundCycleLimit;
        global.currentDayTrigger = localDayTrigger;
        global.currentNightTrigger = localNightTrigger;
      } catch (e) {}
      if (snap.aeroRuleFlags && typeof snap.aeroRuleFlags === 'object') {
        aeroRuleFlags = {
          dayR: snap.aeroRuleFlags.dayR !== false,
          dayP: snap.aeroRuleFlags.dayP !== false,
          nightR: snap.aeroRuleFlags.nightR !== false,
          nightP: snap.aeroRuleFlags.nightP !== false
        };
      }

      // 2) 确保 3D 舞台与全部 16 枚棋子网格已初始化就绪
      init3DStage();

      // 3) 还原回合顺序、计数、昼夜状态与胜者榜
      const rawOrder = Array.isArray(snap.turnOrder) ? snap.turnOrder : [];
      const uniqOrder = rawOrder.filter((c, idx) => BASE_PLAYERS.includes(c) && rawOrder.indexOf(c) === idx);
      players = uniqOrder.length === 4 ? uniqOrder : [...BASE_PLAYERS];

      const idxVal = parseInt(snap.currentTurnIndex, 10);
      activePlayerIdx = (!isNaN(idxVal) && idxVal >= 0 && idxVal < players.length) ? idxVal : 0;
      completedTurns = Math.max(0, parseInt(snap.completedTurns, 10) || 0);
      currentRound = Math.max(1, Math.min(localRoundCycleLimit, parseInt(snap.currentRoundCycle, 10) || 1));
      isDayTime = typeof snap.isDayTime === 'boolean' ? snap.isDayTime : true;
      currentDayMix = isDayTime ? 1.0 : 0.0;
      targetDayMix = currentDayMix;
      consecutiveSixes = Math.max(0, parseInt(snap.consecutiveSixes, 10) || 0);
      finishedOrder = Array.isArray(snap.winners)
        ? snap.winners.filter((c, i) => BASE_PLAYERS.includes(c) && snap.winners.indexOf(c) === i)
        : [];
      firstWinnerVoteShown = !!snap.firstWinnerVoteShown || finishedOrder.length > 0;
      matchEnded = !!snap.matchEnded || finishedOrder.length >= players.length;

      // 开局定序阶段联机重连保留/还原 openingRollState，非定序阶段清理定序态
      if (isMpSync && snap.isOpeningRollPhase) {
        isOpeningRollPhase = true;
        if (snap.openingRollState && typeof snap.openingRollState === 'object') {
          const rawOs = snap.openingRollState;
          openingRollState = {
            phase: rawOs.phase || 'waiting_human',
            scores: {
              blue: Array.isArray(rawOs.scores?.blue) ? [...rawOs.scores.blue] : [],
              yellow: Array.isArray(rawOs.scores?.yellow) ? [...rawOs.scores.yellow] : [],
              purple: Array.isArray(rawOs.scores?.purple) ? [...rawOs.scores.purple] : [],
              pink: Array.isArray(rawOs.scores?.pink) ? [...rawOs.scores.pink] : []
            },
            tiedColors: Array.isArray(rawOs.tiedColors) ? [...rawOs.tiedColors] : [],
            finalOrder: Array.isArray(rawOs.finalOrder) ? [...rawOs.finalOrder] : [],
            autoSecondsLeft: typeof rawOs.autoSecondsLeft === 'number' ? rawOs.autoSecondsLeft : undefined,
            timers: []
          };
        } else if (prevOpeningRollState && typeof prevOpeningRollState === 'object') {
          openingRollState = {
            phase: prevOpeningRollState.phase || 'waiting_human',
            scores: {
              blue: Array.isArray(prevOpeningRollState.scores?.blue) ? [...prevOpeningRollState.scores.blue] : [],
              yellow: Array.isArray(prevOpeningRollState.scores?.yellow) ? [...prevOpeningRollState.scores.yellow] : [],
              purple: Array.isArray(prevOpeningRollState.scores?.purple) ? [...prevOpeningRollState.scores.purple] : [],
              pink: Array.isArray(prevOpeningRollState.scores?.pink) ? [...prevOpeningRollState.scores.pink] : []
            },
            tiedColors: Array.isArray(prevOpeningRollState.tiedColors) ? [...prevOpeningRollState.tiedColors] : [],
            finalOrder: Array.isArray(prevOpeningRollState.finalOrder) ? [...prevOpeningRollState.finalOrder] : [],
            autoSecondsLeft: prevOpeningRollState.autoSecondsLeft,
            timers: []
          };
        } else {
          openingRollState = {
            phase: 'waiting_human',
            scores: { blue: [], yellow: [], purple: [], pink: [] },
            tiedColors: [],
            finalOrder: [],
            timers: []
          };
        }
      } else {
        isOpeningRollPhase = false;
        openingRollState = null;
      }
      isVotePaused = false;
      isDiceRolling = false;
      isAnimatingMove = false;
      aiCallingRoll = false;
      pausedPendingAction = null;
      pendingPostRollArgs = null;

      lastDiceValue = Math.max(1, Math.min(6, parseInt(snap.lastDiceValue, 10) || 6));
      pendingDice = Math.max(1, parseInt(snap.pendingDice, 10) || lastDiceValue);
      gameSpeedMultiplier = (!isAeroMultiplayer && snap.gameSpeedMultiplier === 2) ? 2 : 1;
      spectatorFastMode = !!snap.spectatorFastMode;

      // 4) 100% 还原全部 4 色 × 4 枚棋子数据
      const validStates = new Set(['home', 'ready', 'active', 'runway', 'done']);
      BASE_PLAYERS.forEach(c => {
        const srcArr = Array.isArray(snap.pieces[c]) ? snap.pieces[c] : [];
        gameState[c] = [0, 1, 2, 3].map(i => {
          const item = srcArr[i] || {};
          let st = validStates.has(item.state) ? item.state : 'home';
          if (item.finished === true) st = 'done';
          let pos = parseInt(item.pos, 10);
          if (isNaN(pos) || pos < 0) pos = 0;
          if (st === 'active') pos = pos % 52;
          else if (st === 'runway') pos = Math.min(5, pos);
          else if (st === 'home' || st === 'ready') pos = 0;
          const rawSteps = (typeof item.stepCount === 'number') ? item.stepCount : item.steps;
          let steps = parseInt(rawSteps, 10);
          if (isNaN(steps) || steps < 0) steps = 0;
          return { state: st, pos, steps };
        });
      });

      // 5) 还原玩家席位配置、头像与昵称
      tempAIFactions.clear();
      const roster = global.GLOBAL_CHIBI_ROSTER || [];
      if (isMpSync && global.MultiplayerApp && MultiplayerApp.getRoom()) {
        const room = MultiplayerApp.getRoom();
        const myPid = MultiplayerApp.getPeerId();
        const mySeat = Array.isArray(room.seats)
          ? room.seats.find(s => s.occupied && !s.isAI && !s.disconnected && s.peerId === myPid)
          : null;
        if (mySeat) myAeroColor = BASE_PLAYERS[mySeat.seatIdx] || myAeroColor;
        BASE_PLAYERS.forEach((c, idx) => {
          const rs = room.seats && room.seats[idx];
          const isOfflineAI = !!(rs && (rs.disconnected || rs.aiTakeover || rs.aiControlled));
          if (isOfflineAI) tempAIFactions.add(c);
          const isMe = !!(rs && rs.occupied && !rs.isAI && !isOfflineAI && rs.peerId === myPid);
          const isRemote = !!(rs && rs.occupied && !rs.isAI && !isOfflineAI && rs.peerId !== myPid);
          seatControllers[c] = {
            isLocal: isMe,
            isAI: !rs || (!!rs.isAI && !isOfflineAI),
            aiTakeover: isOfflineAI,
            isRemoteHuman: isRemote,
            nickname: rs ? (rs.lastNickname || rs.nickname) : 'AI'
          };
        });
        applyAeroCharacterPortraits();
      } else {
        const cfgs = (snap.playerConfigs && typeof snap.playerConfigs === 'object') ? snap.playerConfigs : {};
        let foundLocal = null;
        BASE_PLAYERS.forEach((c, idx) => {
          const pc = cfgs[c] || {};
          const ch = (pc.characterId && roster.find(r => r.id === pc.characterId)) || null;
          const isLoc = !!pc.isLocal;
          if (isLoc && !foundLocal) foundLocal = c;
          seatControllers[c] = {
            isLocal: isLoc,
            isAI: !isLoc,
            aiTakeover: false,
            isRemoteHuman: false,
            nickname: pc.nickname || pc.name || `${idx + 1}P`
          };
          if (pc.name) FACTIONS_CONFIG[c].name = pc.name;
          if (pc.avatar) FACTIONS_CONFIG[c].avatar = pc.avatar;
          else if (ch && ch.avatar) FACTIONS_CONFIG[c].avatar = ch.avatar;
          if (pc.characterId) FACTIONS_CONFIG[c].characterId = pc.characterId;

          const imgEl = document.getElementById(`hud-portrait-${c}`);
          if (imgEl && FACTIONS_CONFIG[c].avatar) {
            imgEl.src = FACTIONS_CONFIG[c].avatar;
            imgEl.alt = FACTIONS_CONFIG[c].name;
          }
          const lblEl = document.getElementById(`lbl-aero-name-${c}`);
          if (lblEl) {
            const shortLabel = ch ? `${idx + 1}P ${ch.name}` : String(FACTIONS_CONFIG[c].name || `${idx + 1}P`).replace(/\s*\([^)]*\)\s*$/, '');
            lblEl.innerText = shortLabel;
          }
        });
        myAeroColor = foundLocal || (BASE_PLAYERS.includes(snap.myAeroColor) ? snap.myAeroColor : 'blue');
        if (!foundLocal) {
          seatControllers[myAeroColor].isLocal = true;
          seatControllers[myAeroColor].isAI = false;
        }
      }

      // 6) 防死锁兜底 + 还原选子待机态校验
      players.forEach(c => {
        if (!finishedOrder.includes(c) && gameState[c] && gameState[c].length === 4 && gameState[c].every(b => b.state === 'done')) {
          finishedOrder.push(c);
        }
      });
      if (finishedOrder.length >= players.length) {
        matchEnded = true;
      }
      let autoAdvancedSeat = false;
      if (!matchEnded && !isOpeningRollPhase && hasSeatFinished(players[activePlayerIdx])) {
        let foundUnfinished = -1;
        for (let step = 1; step <= players.length; step++) {
          const candidate = (activePlayerIdx + step) % players.length;
          if (!hasSeatFinished(players[candidate])) {
            foundUnfinished = candidate;
            break;
          }
        }
        if (foundUnfinished !== -1) {
          activePlayerIdx = foundUnfinished;
          autoAdvancedSeat = true;
        } else {
          matchEnded = true;
        }
      }

      const curColor = players[activePlayerIdx];
      let canWaitChoice = !autoAdvancedSeat && !isOpeningRollPhase && !!snap.waitingForPlayerChoice && !matchEnded;
      if (canWaitChoice) {
        const hasElig = gameState[curColor].some(b => isPieceEligibleForMove(b, lastDiceValue));
        if (!hasElig) canWaitChoice = false;
      }
      waitingForPlayerChoice = canWaitChoice;
      const hintBox = document.getElementById('action-hint-box');
      if (hintBox) {
        hintBox.classList.toggle('hidden', !(waitingForPlayerChoice && isHumanActiveTurn(curColor)));
      }

      // 7) 刷新顺位徽章、回合胶囊、3D 棋子位置/前进朝向、昼夜光照与 HUD 卡片
      const rankLabels = ['第1先手', '第2顺位', '第3顺位', '第4顺位'];
      players.forEach((c, idx) => {
        const badge = document.getElementById(`seat-order-${c}`);
        if (badge) badge.innerText = rankLabels[idx];
      });
      const roundEl = document.getElementById('game-round-counter');
      if (roundEl) roundEl.innerText = `昼夜轮换: 第 ${currentRound} / ${localRoundCycleLimit} 大回合`;

      const testVoteBtn = document.getElementById('btn-test-fill-votes');
      if (testVoteBtn) {
        testVoteBtn.classList.add('hidden');
        testVoteBtn.style.display = 'none';
      }
      const speedBtn = document.getElementById('btn-spectator-speed');
      if (speedBtn) speedBtn.innerText = spectatorFastMode ? '观战倍速: 4× (极速快进)' : '观战倍速: 1× (正常)';

      setCrystalDiceFace(lastDiceValue);
      const diceTxt = document.getElementById('dice-result-text');
      if (diceTxt) {
        diceTxt.innerText = waitingForPlayerChoice
          ? `掷出了 ${lastDiceValue} 点 · 请选子`
          : '待命 · 按 SPACE';
      }

      BASE_PLAYERS.forEach(c => {
        (birdMeshes[c] || []).forEach(m => {
          if (m) m.userData.isMovingAnim = false;
        });
      });

      syncSeatLayoutDocking();
      updateSpeedButtonUI();
      ensureAeroHudButtons();
      snapAll3DMeeplesImmediately();
      updateTurnAtmosphereVisuals(false);
      updateGameUI();

      safePlaySound('open');
      const curName = FACTIONS_CONFIG[curColor] ? FACTIONS_CONFIG[curColor].name : curColor;
      const logEl = document.getElementById('game-event-log');
      if (logEl) {
        logEl.innerText = isMpSync
          ? `【重连同步】已无缝还原最新对局（${snap.summary || ''}），当前轮到【${curName}】！`
          : `【读档恢复】已还原对局进度（${snap.summary || ''}），轮到【${curName}】行动！`;
      }
      showAeroToast(isMpSync ? '重连同步完成，已恢复最新战局' : '读档成功，已原地恢复对局');

      // 8) 若处于开局定序重连则还原定序弹窗与倒计时；否则若轮到本端控制 AI 且未暂停，自动续接行动
      if (isOpeningRollPhase && openingRollState) {
        const openModalEl = document.getElementById('modal-aero-opening-roll');
        if (openModalEl) openModalEl.classList.remove('hidden');
        renderOpeningRollModal();
        if (openingRollState.phase === 'done' && openingRollState.finalOrder.length === 4) {
          if (typeof openingRollState.autoSecondsLeft !== 'number' || openingRollState.autoSecondsLeft <= 0) {
            openingRollState.autoSecondsLeft = 4;
          }
          const gen = matchGen;
          const countdownTid = setInterval(() => {
            if (gen !== matchGen || !isOpeningRollPhase || !openingRollState || openingRollState.phase !== 'done') {
              clearInterval(countdownTid);
              return;
            }
            if (isGlobalMultiplayerPaused()) return;
            openingRollState.autoSecondsLeft--;
            renderOpeningRollModal();
            if (openingRollState.autoSecondsLeft <= 0) {
              clearInterval(countdownTid);
              finishOpeningRollPhase();
            }
          }, 1000);
          openingRollState.timers.push(countdownTid);
        } else if (isAeroMultiplayer && global.MultiplayerApp && MultiplayerApp.isHost() && !isMatchPaused) {
          hostCheckAndResolveMultiplayerOpening();
        }
      } else if (!matchEnded && !isMatchPaused && shouldLocalDriveBot(curColor)) {
        scheduleAeroTimer(() => driveTakeoverChoiceOrRoll(curColor), getAeroDelay(620), { pendingAction: 'ai_turn' });
      }
      return true;
    }

    function loadFromSave(snapshot) {
      return applyMatchSnapshot(snapshot, { isMultiplayerSync: false });
    }

    function isAeroBlockingModalOpen() {
      const openModals = document.querySelectorAll('.modal-backdrop:not(.hidden)');
      for (let i = 0; i < openModals.length; i++) {
        const m = openModals[i];
        if (m.id === 'modal-aero-opening-roll' && isOpeningRollPhase) continue;
        return true;
      }
      const pauseOverlay = document.getElementById('zll-match-pause-overlay');
      if (pauseOverlay && !pauseOverlay.classList.contains('hidden') && pauseOverlay.style.display !== 'none') {
        return true;
      }
      return false;
    }

    let lastSpaceTriggerMs = 0;
    function handleSpaceKey() {
      const now = performance.now();
      if (now - lastSpaceTriggerMs < 90) return false;
      const aero = document.getElementById('view-game-aero');
      if (!aero || aero.classList.contains('hidden')) return false;
      if (isGlobalMultiplayerPaused()) return false;
      if (isAeroBlockingModalOpen()) return false;
      lastSpaceTriggerMs = now;

      if (isOpeningRollPhase) {
        handleOpeningRollAction();
        return true;
      }
      if (!isVotePaused && !matchEnded && isHumanActiveTurn(players[activePlayerIdx])) {
        if (waitingForPlayerChoice) autoPickMove();
        else playerRollDice();
        return true;
      }
      return false;
    }

    if (!global.__aeroV2KeydownBound) {
      global.__aeroV2KeydownBound = true;
      global.addEventListener('keydown', (e) => {
        if (e.code !== 'Space') return;
        const aero = document.getElementById('view-game-aero');
        if (!aero || aero.classList.contains('hidden')) return;
        const tag = document.activeElement ? document.activeElement.tagName : '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (isAeroBlockingModalOpen()) return;
        e.preventDefault();
        handleSpaceKey();
      });
    }

    // 注册《日夜飞行棋 3D》联机实时指令接收器与状态快照提供器
    function registerMultiplayerHook() {
      if (!global.MultiplayerApp) return;
      if (typeof global.MultiplayerApp.registerSnapshotProvider === 'function') {
        global.MultiplayerApp.registerSnapshotProvider('aero', () => buildMatchSnapshot());
      }
      if (typeof global.MultiplayerApp.registerGameHandler !== 'function') return;
      global.MultiplayerApp.registerGameHandler('aero', (action, data) => {
        if (action === '__state_snapshot_apply__') {
          const snap = (data && data.snapshot && data.snapshot.pieces) ? data.snapshot : data;
          applyMatchSnapshot(snap, { isMultiplayerSync: true });
          return;
        }
        if (!isAeroMultiplayer) return;
        if (action === '__seat_ai_takeover__' || action === '__seat_takeover__') {
          const col = BASE_PLAYERS[data && typeof data.seatIdx === 'number' ? data.seatIdx : -1];
          if (col) setSeatAITakeover(col, true, data || {});
          return;
        }
        if (action === '__seat_reconnected__') {
          const col = BASE_PLAYERS[data && typeof data.seatIdx === 'number' ? data.seatIdx : -1];
          if (col) setSeatAITakeover(col, false, data || {});
          return;
        }
        if (action === '__match_paused__') {
          setAeroMatchPaused(!!(data && data.paused), (data && data.reason) || '', (data && data.byNickname) || '');
          return;
        }
        if (action === 'opening_roll_one' && openingRollState) {
          openingRollState.scores[data.color] = [data.val];
          safePlaySound('dice');
          renderOpeningRollModal();
          if (MultiplayerApp.isHost()) {
            hostCheckAndResolveMultiplayerOpening();
          }
          return;
        }
        if (action === 'opening_resolved' && data.scores && data.finalOrder) {
          applySyncedOpeningResult(data.scores, data.finalOrder);
          return;
        }
        if (action === 'opening_finish') {
          finishOpeningRollPhase();
          return;
        }
        if (action === 'roll') {
          executeDiceRoll(data.dice, data.dnRand, data.forcedAiPick);
          return;
        }
        if (action === 'pick_piece') {
          waitingForPlayerChoice = false;
          clearMovePreview();
          const hintBox = document.getElementById('action-hint-box');
          if (hintBox) hintBox.classList.add('hidden');
          performPieceAction(data.color, data.idx, data.steps);
          return;
        }
        if (action === 'vote') {
          castEndgameVote(data.choice, data.color, true);
        }
      });
    }

    registerMultiplayerHook();
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        registerMultiplayerHook();
        ensureAeroHudButtons();
      });
    } else {
      ensureAeroHudButtons();
    }

    // =========================================================================
    // 18. 公开模块 API
    // =========================================================================
    return {
      version: '2.0.0',
      EXTERNAL_ASSET_SLOTS,
      launchFlightChessGame,
      launchFromWizard: launchAeroFromWizard,
      launchAeroFromWizard,
      launchAeroMultiplayer,
      returnToMainMenu,
      exitToMenu: returnToMainMenu,
      restart: launchFlightChessGame,
      saveCurrentMatch,
      loadFromSave,
      buildMatchSnapshot,
      toggleMultiplayerPause,
      isMatchPaused: () => isMatchPaused,
      getTempAIFactions: () => Array.from(tempAIFactions),
      rollDice: playerRollDice,
      playerRollDice,
      toggleCameraMode,
      toggleDayNight,
      toggleGameSpeed,
      toggleSpectatorSpeed,
      autoPickMove,
      handleOpeningRollAction,
      castEndgameVote,
      closeEndgameVoteModal,
      testSimulateThreeEndVotes,
      on3DBirdClicked,
      handleSpaceKey,
      setQualityTier: (tier) => applyAeroQualityTier(tier, true),
      getQualityTier: () => currentAeroQualityTier,
      probeExternalAssets: () => probeAndHotSwapExternalAssets(true),
      spawnFireworksInto,
      updateFireworkBursts,
      buildLakeFireflies,
      getState: () => ({
        players: [...players],
        activePlayer: players[activePlayerIdx],
        currentTurnIndex: activePlayerIdx,
        completedTurns,
        isDayTime,
        currentRound,
        consecutiveSixes,
        gameSpeedMultiplier,
        spectatorFastMode,
        isOpeningRollPhase,
        waitingForPlayerChoice,
        isVotePaused,
        isMatchPaused,
        tempAIFactions: Array.from(tempAIFactions),
        winners: [...finishedOrder],
        isAeroMultiplayer,
        myAeroColor,
        matchEnded,
        loadedExternalSlots: { ...loadedExternalSlots }
      })
    };
  })();

  // 挂载主命名空间与必要全局兼容别名（兼容大厅 / 弹窗 / 联机 / 五子棋烟花复用）
  global.AeroApp = AeroApp;
  global.launchFlightChessGame = AeroApp.launchFlightChessGame;
  global.launchAeroFromWizard = AeroApp.launchAeroFromWizard;
  global.launchAeroMultiplayer = AeroApp.launchAeroMultiplayer;
  global.returnToMainMenu = AeroApp.returnToMainMenu;
  global.playerRollDice = AeroApp.playerRollDice;
  global.rollDice = AeroApp.rollDice;
  global.toggleCameraMode = AeroApp.toggleCameraMode;
  global.toggleDayNight = AeroApp.toggleDayNight;
  global.toggleGameSpeed = AeroApp.toggleGameSpeed;
  global.toggleSpectatorSpeed = AeroApp.toggleSpectatorSpeed;
  global.autoPickMove = AeroApp.autoPickMove;
  global.handleOpeningRollAction = AeroApp.handleOpeningRollAction;
  global.castEndgameVote = AeroApp.castEndgameVote;
  global.closeEndgameVoteModal = AeroApp.closeEndgameVoteModal;
  global.testSimulateThreeEndVotes = AeroApp.testSimulateThreeEndVotes;
  global.on3DBirdClicked = AeroApp.on3DBirdClicked;
  global.spawnFireworksInto = AeroApp.spawnFireworksInto;
  global.updateFireworkBursts = AeroApp.updateFireworkBursts;
  global.buildLakeFireflies = AeroApp.buildLakeFireflies;
})(window);
