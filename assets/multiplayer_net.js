/**
 * 《众乐乐桌游》免费可商用三通道多人联机引擎 (MultiplayerNet & MatchRNG)
 * -------------------------------------------------------------------------
 * 架构组成（100% 自研原生代码 + W3C 标准 API，零收费 SDK，可自由商用）：
 *  1. MatchRNG        : Mulberry32 确定性伪随机数引擎，保障多端随机事件一致且不干扰渲染帧率。
 *  2. BroadcastChannel: 同机多窗口 0ms 离线直连与自动房间发现。
 *  3. LanWsClient     : 对接本地零依赖 lan_server.py (ws://<IP>:7777/ws)，支持纯离线路由器局域网直连。
 *  4. MqttWebRtcNet   : 纯原生 MQTT v3.1.1 over WSS 房间大厅发现 + W3C WebRTC DataChannel P2P 直连（含信令分片兜底）。
 */
(function () {
  'use strict';

  // =========================================================================
  // 1. 确定性伪随机数生成器 (Mulberry32) —— 专供对局逻辑随机源，绝不污染 Math.random
  // =========================================================================
  const MatchRNG = (() => {
    let state = (Date.now() ^ 0x9E3779B9) >>> 0;
    let enabled = false;

    function setSeed(seed) {
      state = (Number(seed) >>> 0) || 0x12345678;
      enabled = true;
    }
    function disable() {
      enabled = false;
    }
    function isEnabled() {
      return enabled;
    }
    function getState() {
      return state >>> 0;
    }
    function setState(st) {
      if (typeof st === 'number' && !Number.isNaN(st)) {
        state = st >>> 0;
      }
    }
    function next() {
      if (!enabled) return Math.random();
      state = (state + 0x6D2B79F5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    function int(min, max) {
      return Math.floor(next() * (max - min + 1)) + min;
    }
    return { setSeed, disable, isEnabled, getState, setState, next, int };
  })();

  window.MatchRNG = MatchRNG;

  // =========================================================================
  // 2. 纯原生轻量 MQTT v3.1.1 over WebSocket 客户端（零外部 CDN 依赖）
  // =========================================================================
  const utf8Enc = new TextEncoder();
  const utf8Dec = new TextDecoder('utf-8');

  function encodeMqttVarLen(len) {
    const out = [];
    do {
      let digit = len % 128;
      len = Math.floor(len / 128);
      if (len > 0) digit |= 0x80;
      out.push(digit);
    } while (len > 0);
    return out;
  }

  function encodeMqttStr(str) {
    const b = utf8Enc.encode(str);
    const res = new Uint8Array(2 + b.length);
    res[0] = (b.length >> 8) & 0xFF;
    res[1] = b.length & 0xFF;
    res.set(b, 2);
    return res;
  }

  class MiniMqttClient {
    constructor(urls, clientId, onMessage, onStatusChange) {
      this.urls = urls;
      this.urlIdx = 0;
      this.clientId = clientId;
      this.onMessage = onMessage;
      this.onStatusChange = onStatusChange;
      this.ws = null;
      this.connected = false;
      this.rxBuf = new Uint8Array(0);
      this.subs = new Set();
      this.pktId = 1;
      this.pingTimer = null;
      this.reconnectTimer = null;
      this.connectTimeout = null;
      this.closedManually = false;
    }

    connect() {
      this.closedManually = false;
      this._cleanupSocket();
      const url = this.urls[this.urlIdx % this.urls.length];
      let ws;
      try {
        ws = new WebSocket(url, 'mqtt');
        ws.binaryType = 'arraybuffer';
        this.ws = ws;
      } catch (e) {
        this.urlIdx = (this.urlIdx + 1) % this.urls.length;
        this._scheduleReconnect();
        return;
      }

      this.connectTimeout = setTimeout(() => {
        if (this.ws === ws && !this.connected) {
          try { ws.close(); } catch (e) {}
        }
      }, 6000);

      ws.onopen = () => {
        if (this.ws !== ws) return;
        // 发送 MQTT 3.1.1 CONNECT 报文
        const proto = new Uint8Array([0x00, 0x04, 0x4D, 0x51, 0x54, 0x54, 0x04, 0x02, 0x00, 0x1E]);
        const cid = encodeMqttStr(this.clientId);
        const remLen = proto.length + cid.length;
        const varLen = encodeMqttVarLen(remLen);
        const pkt = new Uint8Array(1 + varLen.length + remLen);
        pkt[0] = 0x10;
        pkt.set(varLen, 1);
        pkt.set(proto, 1 + varLen.length);
        pkt.set(cid, 1 + varLen.length + proto.length);
        this._sendRaw(pkt);
      };

      ws.onmessage = (ev) => {
        if (this.ws !== ws) return;
        if (!(ev.data instanceof ArrayBuffer)) return;
        const chunk = new Uint8Array(ev.data);
        const merged = new Uint8Array(this.rxBuf.length + chunk.length);
        merged.set(this.rxBuf, 0);
        merged.set(chunk, this.rxBuf.length);
        this.rxBuf = merged;
        this._parsePackets(ws);
      };

      ws.onerror = () => {};

      ws.onclose = () => {
        if (this.ws !== ws) return;
        if (this.connectTimeout) { clearTimeout(this.connectTimeout); this.connectTimeout = null; }
        const wasConnected = this.connected;
        this.connected = false;
        this.ws = null;
        if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
        if (wasConnected && this.onStatusChange) this.onStatusChange(false, url);
        if (!this.closedManually) {
          this.urlIdx = (this.urlIdx + 1) % this.urls.length;
          this._scheduleReconnect();
        }
      };
    }

    _parsePackets(ws) {
      let offset = 0;
      while (offset + 2 <= this.rxBuf.length) {
        const typeFlags = this.rxBuf[offset];
        let mult = 1;
        let remLen = 0;
        let pos = offset + 1;
        let completeLen = false;
        while (pos < this.rxBuf.length) {
          const b = this.rxBuf[pos++];
          remLen += (b & 0x7F) * mult;
          if ((b & 0x80) === 0) {
            completeLen = true;
            break;
          }
          mult *= 128;
          if (mult > 128 * 128 * 128) {
            this.rxBuf = new Uint8Array(0);
            return;
          }
        }
        if (!completeLen || pos + remLen > this.rxBuf.length) break;

        const body = this.rxBuf.subarray(pos, pos + remLen);
        offset = pos + remLen;
        const pktType = typeFlags & 0xF0;

        if (pktType === 0x20) {
          // CONNACK
          if (this.connectTimeout) { clearTimeout(this.connectTimeout); this.connectTimeout = null; }
          if (body.length >= 2 && body[1] === 0) {
            this.connected = true;
            if (this.onStatusChange) this.onStatusChange(true, this.urls[this.urlIdx % this.urls.length]);
            this.subs.forEach(t => this._sendSubscribe(t));
            if (this.pingTimer) clearInterval(this.pingTimer);
            this.pingTimer = setInterval(() => {
              if (this.connected) this._sendRaw(new Uint8Array([0xC0, 0x00]));
            }, 20000);
          } else {
            // CONNACK 拒绝（返回码 !== 0 或异常）：主动断开并切到下一个备用节点，杜绝清除超时后永久挂死
            this.connected = false;
            this.rxBuf = new Uint8Array(0);
            if (ws && ws.readyState !== WebSocket.CLOSED) {
              try { ws.close(); } catch (e) {}
            } else if (!this.closedManually) {
              this.ws = null;
              this.urlIdx = (this.urlIdx + 1) % this.urls.length;
              this._scheduleReconnect();
            }
            return;
          }
        } else if (pktType === 0x30) {
          // PUBLISH
          if (body.length >= 2) {
            const tLen = (body[0] << 8) | body[1];
            if (2 + tLen <= body.length) {
              const topic = utf8Dec.decode(body.subarray(2, 2 + tLen));
              const qos = (typeFlags >> 1) & 0x03;
              const pStart = 2 + tLen + (qos > 0 ? 2 : 0);
              if (pStart <= body.length) {
                const payloadStr = utf8Dec.decode(body.subarray(pStart));
                if (this.onMessage) this.onMessage(topic, payloadStr);
              }
            }
          }
        }
      }
      if (offset > 0) {
        this.rxBuf = this.rxBuf.slice(offset);
      }
    }

    _sendRaw(bytes) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        try { this.ws.send(bytes); return true; } catch (e) {}
      }
      return false;
    }

    _sendSubscribe(topic) {
      if (!this.connected) return;
      const id = (this.pktId++ & 0x7FFF) || 1;
      const tBytes = encodeMqttStr(topic);
      const remLen = 2 + tBytes.length + 1;
      const varLen = encodeMqttVarLen(remLen);
      const pkt = new Uint8Array(1 + varLen.length + remLen);
      pkt[0] = 0x82;
      pkt.set(varLen, 1);
      let p = 1 + varLen.length;
      pkt[p++] = (id >> 8) & 0xFF;
      pkt[p++] = id & 0xFF;
      pkt.set(tBytes, p);
      pkt[p + tBytes.length] = 0x00;
      this._sendRaw(pkt);
    }

    subscribe(topic) {
      this.subs.add(topic);
      if (this.connected) this._sendSubscribe(topic);
    }

    publish(topic, text) {
      if (!this.connected) return false;
      const tBytes = encodeMqttStr(topic);
      const pBytes = utf8Enc.encode(text);
      const remLen = tBytes.length + pBytes.length;
      const varLen = encodeMqttVarLen(remLen);
      const pkt = new Uint8Array(1 + varLen.length + remLen);
      pkt[0] = 0x30;
      pkt.set(varLen, 1);
      pkt.set(tBytes, 1 + varLen.length);
      pkt.set(pBytes, 1 + varLen.length + tBytes.length);
      return this._sendRaw(pkt);
    }

    _scheduleReconnect() {
      if (this.closedManually || this.reconnectTimer) return;
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        if (!this.closedManually) this.connect();
      }, 2800);
    }

    _cleanupSocket() {
      if (this.connectTimeout) { clearTimeout(this.connectTimeout); this.connectTimeout = null; }
      if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
      if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
      this.rxBuf = new Uint8Array(0);
      if (this.ws) {
        try { this.ws.onclose = null; this.ws.close(); } catch (e) {}
        this.ws = null;
      }
      this.connected = false;
    }

    close() {
      this.closedManually = true;
      this._cleanupSocket();
    }
  }

  // =========================================================================
  // 3. 大包分片重组与幂等去重器（支持自定义地图 JSON 跨 WebRTC / MQTT 可靠传输）
  // =========================================================================
  class PacketDeduperAndChunker {
    constructor(onFullPacket) {
      this.onFullPacket = onFullPacket;
      this.seenIds = new Map();       // msgId -> timestamp
      this.partialMap = new Map();    // msgId -> { total, parts: Map, ts }
      this.seq = 1;
      this.partialTtlMs = 30000;
      this.cleanupTimer = setInterval(() => this.pruneExpiredPartials(), 15000);
    }

    pruneExpiredPartials(now = Date.now()) {
      if (this.partialMap.size === 0) return;
      for (const [k, entry] of this.partialMap.entries()) {
        if (!entry || now - (entry.ts || 0) > this.partialTtlMs) {
          this.partialMap.delete(k);
        }
      }
    }

    makeFrames(envelopeObj, maxChunkChars = 11000) {
      const msgId = `${envelopeObj.from || 'p'}_${Date.now().toString(36)}_${(this.seq++).toString(36)}`;
      const fullObj = { ...envelopeObj, _mid: msgId };
      const raw = JSON.stringify(fullObj);
      if (raw.length <= maxChunkChars) {
        return [raw];
      }
      const total = Math.ceil(raw.length / maxChunkChars);
      const frames = [];
      for (let i = 0; i < total; i++) {
        frames.push(JSON.stringify({
          _chunkId: msgId,
          _idx: i,
          _tot: total,
          to: envelopeObj.to,
          from: envelopeObj.from,
          _part: raw.slice(i * maxChunkChars, (i + 1) * maxChunkChars)
        }));
      }
      return frames;
    }

    ingestRaw(rawText) {
      if (!rawText || typeof rawText !== 'string') return;
      let obj;
      try { obj = JSON.parse(rawText); } catch (e) { return; }
      if (!obj || typeof obj !== 'object') return;

      const now = Date.now();
      if (this.seenIds.size > 600) {
        for (const [k, t] of this.seenIds.entries()) {
          if (now - t > 60000) this.seenIds.delete(k);
        }
      }

      if (obj._chunkId && typeof obj._tot === 'number') {
        if (obj._tot <= 0 || obj._tot > 512) return;
        if (this.seenIds.has(obj._chunkId)) return;
        if (this.partialMap.size > 32) this.pruneExpiredPartials(now);
        let entry = this.partialMap.get(obj._chunkId);
        if (!entry) {
          entry = { total: obj._tot, parts: new Map(), ts: now };
          this.partialMap.set(obj._chunkId, entry);
        } else {
          entry.ts = now;
        }
        entry.parts.set(obj._idx, obj._part || '');
        if (entry.parts.size >= entry.total) {
          this.partialMap.delete(obj._chunkId);
          let joined = '';
          for (let i = 0; i < entry.total; i++) joined += (entry.parts.get(i) || '');
          this.ingestRaw(joined);
        }
        return;
      }

      if (obj._mid) {
        if (this.seenIds.has(obj._mid)) return;
        this.seenIds.set(obj._mid, now);
      }
      this.onFullPacket(obj);
    }
  }

  // =========================================================================
  // 4. 多人联机总控引擎 (MultiplayerApp)
  // =========================================================================
  const TOPIC_PREFIX = 'zll_tt_v1_2026';
  const DEFAULT_WSS_BROKERS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt'
  ];
  const RTC_ICE_SERVERS = [
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' }
  ];

  // 使用 sessionStorage 保证同一台电脑开多个独立窗口/标签页时拥有各自不同的 peerId！
  let myPeerId = '';
  try {
    myPeerId = sessionStorage.getItem('zll_session_peer_id') || '';
    if (!myPeerId) {
      myPeerId = 'p_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
      sessionStorage.setItem('zll_session_peer_id', myPeerId);
    }
  } catch (e) {
    myPeerId = 'p_' + Math.random().toString(36).slice(2, 10);
  }

  let myNickname = '桌游弈客';
  try {
    const savedNick = localStorage.getItem('zll_player_nickname_v1');
    if (savedNick && savedNick.trim()) {
      myNickname = savedNick.trim().slice(0, 12);
    } else {
      myNickname = '玩家' + Math.floor(100 + Math.random() * 900);
      localStorage.setItem('zll_player_nickname_v1', myNickname);
    }
  } catch (e) {}

  let customBrokerUrl = '';
  try {
    customBrokerUrl = localStorage.getItem('zll_custom_wss_broker_v1') || '';
  } catch (e) {}

  const LAN_ENDPOINT_STORAGE_KEY = 'zll_lan_host_endpoint_v1';
  const LAN_WS_BACKOFF_MS = [1000, 2000, 4000, 8000];

  function sanitizeRoomCode(raw) {
    const clean = String(raw ?? '').trim().replace(/\s+/g, '');
    return /^[A-Za-z0-9_-]{4,16}$/.test(clean) ? clean : '';
  }

  function sanitizePeerId(raw) {
    const clean = String(raw ?? '').trim();
    return /^[A-Za-z0-9_-]{1,48}$/.test(clean) ? clean : '';
  }

  function isLocalLoopbackHost(host) {
    const h = String(host || '').trim().toLowerCase();
    return !h || h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
  }

  function normalizeLanEndpoint(raw) {
    let ep = String(raw ?? '').trim()
      .replace(/^https?:\/\//i, '')
      .replace(/^wss?:\/\//i, '')
      .replace(/\/.*$/, '')
      .trim();
    if (!ep || !/^[A-Za-z0-9.\[\]:-]+$/.test(ep)) return '';
    if (!ep.includes(':')) ep += ':7777';
    return ep;
  }

  function resolveDefaultLanEndpoint() {
    // 若当前页面正是由 7777 端口的 lan_server.py 提供服务，优先直连当前 host
    if (window.location && window.location.protocol && window.location.protocol.startsWith('http')) {
      const port = String(window.location.port || '');
      if (port === '7777' && window.location.host) {
        const directEp = normalizeLanEndpoint(window.location.host);
        if (directEp) return directEp;
      }
    }
    // 非 7777 端口（如桌面客户端 18926/18927/18928 或本地开发服）：优先读取上次成功连上的局域网主机地址
    try {
      const saved = normalizeLanEndpoint(localStorage.getItem(LAN_ENDPOINT_STORAGE_KEY) || '');
      if (saved) return saved;
    } catch (e) {}
    // 未保存过地址时：本地回环端口自动指向 127.0.0.1:7777，非回环主机则指向同主机 7777 端口
    if (window.location && window.location.protocol && window.location.protocol.startsWith('http')) {
      const host = window.location.hostname || '';
      if (!isLocalLoopbackHost(host)) {
        const host7777 = normalizeLanEndpoint(`${host}:7777`);
        if (host7777) return host7777;
      }
    }
    return '127.0.0.1:7777';
  }

  function generateReconnectToken() {
    try {
      if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
        const bytes = new Uint8Array(16);
        window.crypto.getRandomValues(bytes);
        return 'rt_' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (e) {}
    return 'rt_' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function hashReconnectToken(token) {
    const str = String(token || '');
    if (!str) return '';
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    let h3 = 0x85ebca6b;
    let h4 = 0xc2b2ae35;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
      h3 = Math.imul((h3 + ch) ^ (h1 >>> 13), 0xc2b2ae35) >>> 0;
      h4 = Math.imul((h4 ^ (ch << 3)) + h2, 0x27d4eb2d) >>> 0;
    }
    return [h1, h2, h3, h4].map(n => n.toString(16).padStart(8, '0')).join('');
  }

  function saveStoredReconnectToken(roomCode, token) {
    const safeCode = sanitizeRoomCode(roomCode);
    const cleanTok = String(token || '').trim();
    if (!safeCode || !cleanTok) return;
    try {
      sessionStorage.setItem(`zll_reconnect_token_v1_${safeCode}`, cleanTok);
    } catch (e) {}
  }

  function getStoredReconnectToken(roomCode) {
    const safeCode = sanitizeRoomCode(roomCode);
    if (!safeCode) return '';
    try {
      return sessionStorage.getItem(`zll_reconnect_token_v1_${safeCode}`) || '';
    } catch (e) {}
    return '';
  }

  // 网络通道实例
  let bcChannel = null;
  const bcKnownPeers = new Set(); // 已通过同机 BroadcastChannel 收到过消息的对端 peerId
  let lanWs = null;
  let lanWsConnected = false;
  let lanHostEndpoint = resolveDefaultLanEndpoint();
  let lanServerIps = [];
  let lanWsReconnectTimer = null;
  let lanWsReconnectAttempt = 0;
  let lanWsClosedManually = false;

  let mqttClient = null;
  let mqttConnected = false;
  let activeBrokerUrl = '';

  // WebRTC PeerConnections: peerId -> { pc, dc, connected, pendingIceCandidates }
  const rtcPeers = new Map();

  // 房间发现缓存
  const discoveredOnlineRooms = new Map(); // roomCode -> roomCard
  const discoveredLanRooms = new Map();    // roomCode -> roomCard

  // 当前所在房间与局内同步回调
  let currentRoom = null; // null 表示单机模式或未进房
  let isHost = false;
  let announceTimer = null;
  let heartbeatTimer = null;
  let pendingJoinCode = null;
  let pendingJoinTimer = null;
  let pendingJoinRequest = null; // { code, netTypeHint, hostPeerIdHint, charId, retryTimer }
  const hostSeatRawTokens = new Map(); // seatIdx -> raw reconnectToken (仅房主本地缓存，不随 room_state 广播)
  const peerLastSeen = new Map();

  // 局内不断局 / 暂停 / 快照同步状态
  let currentMatchSeed = 0;
  let lastCustomMapProject = null;
  let matchPaused = false;
  let pauseInfo = {
    paused: false,
    byNickname: '',
    reason: '',
    pausedAt: 0,
    hadOfflineAtPause: false
  };
  let offlineBannerCollapsed = false;

  // 游戏层注册的事件处理器与状态快照提供器
  const gameHandlers = {
    aero: null,
    gomoku: null,
    tycoon: null
  };
  const snapshotProviders = {
    aero: null,
    gomoku: null,
    tycoon: null
  };

  const chunker = new PacketDeduperAndChunker(handleEnvelope);

  // 初始化同机 BroadcastChannel（零配置秒通）
  function initBroadcastChannel() {
    if (bcChannel || typeof BroadcastChannel === 'undefined') return;
    try {
      bcChannel = new BroadcastChannel('zll_tabletop_lan_bus_v1');
      bcChannel.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          try {
            const peek = JSON.parse(ev.data);
            if (peek && typeof peek.from === 'string' && peek.from && peek.from !== myPeerId) {
              bcKnownPeers.add(peek.from);
            }
          } catch (e) {}
          chunker.ingestRaw(ev.data);
        }
      };
    } catch (e) {}
  }

  function isUserInLanContext() {
    if (currentRoom && currentRoom.netType === 'lan') return true;
    if (pendingJoinRequest && pendingJoinRequest.netTypeHint === 'lan') return true;
    const lanModal = document.getElementById('modal-lan-lobby');
    if (lanModal && !lanModal.classList.contains('hidden')) return true;
    return false;
  }

  function cancelLanReconnectTimer() {
    if (lanWsReconnectTimer) {
      clearTimeout(lanWsReconnectTimer);
      lanWsReconnectTimer = null;
    }
  }

  function scheduleLanReconnect() {
    if (lanWsClosedManually || lanWsConnected || lanWsReconnectTimer || !isUserInLanContext()) return;
    const delay = LAN_WS_BACKOFF_MS[Math.min(lanWsReconnectAttempt, LAN_WS_BACKOFF_MS.length - 1)];
    lanWsReconnectAttempt++;
    lanWsReconnectTimer = setTimeout(() => {
      lanWsReconnectTimer = null;
      if (!lanWsClosedManually && !lanWsConnected && isUserInLanContext()) {
        connectLanServer(lanHostEndpoint, true, true);
      }
    }, delay);
  }

  // 连接本地或指定局域网 IP 的 lan_server.py WebSocket
  function connectLanServer(endpoint, silent = true, isAutoRetry = false) {
    lanWsClosedManually = false;
    cancelLanReconnectTimer();
    if (endpoint && String(endpoint).trim()) {
      const normalized = normalizeLanEndpoint(endpoint);
      if (normalized) {
        if (!isAutoRetry && normalized !== lanHostEndpoint) {
          lanWsReconnectAttempt = 0;
        }
        lanHostEndpoint = normalized;
      }
    } else if (!lanHostEndpoint) {
      lanHostEndpoint = resolveDefaultLanEndpoint();
    }
    if (!isAutoRetry) {
      lanWsReconnectAttempt = 0;
    }
    if (lanWs) {
      try { lanWs.onclose = null; lanWs.close(); } catch (e) {}
      lanWs = null;
      lanWsConnected = false;
    }
    const wsUrl = `ws://${lanHostEndpoint}/ws`;
    let ws;
    try {
      ws = new WebSocket(wsUrl);
      lanWs = ws;
    } catch (e) {
      updateLobbyConnectionLabels();
      scheduleLanReconnect();
      return;
    }

    ws.onopen = () => {
      if (lanWs !== ws) return;
      lanWsConnected = true;
      lanWsReconnectAttempt = 0;
      cancelLanReconnectTimer();
      try {
        localStorage.setItem(LAN_ENDPOINT_STORAGE_KEY, lanHostEndpoint);
      } catch (e) {}
      const ipInp = document.getElementById('inp-lan-ip-endpoint');
      if (ipInp && (!ipInp.value.trim() || ipInp.value.trim() === '127.0.0.1:7777')) {
        ipInp.value = lanHostEndpoint;
      }
      ws.send(JSON.stringify({ sys: 'hello', peerId: myPeerId }));
      ws.send(JSON.stringify({ sys: 'list_rooms' }));
      if (isHost && currentRoom && currentRoom.netType === 'lan') {
        broadcastRoomAnnouncement();
      } else if (!currentRoom && pendingJoinRequest && pendingJoinRequest.netTypeHint === 'lan') {
        sendPendingJoinRequest();
      }
      updateLobbyConnectionLabels();
      if (!silent) showNetToast(`📶 已连接局域网主机节点 ${lanHostEndpoint}`);
    };

    ws.onmessage = (ev) => {
      if (lanWs !== ws) return;
      if (typeof ev.data !== 'string') return;
      let obj;
      try { obj = JSON.parse(ev.data); } catch (e) { return; }
      if (obj.sys) {
        if (obj.sys === 'welcome' || obj.sys === 'room_list') {
          if (Array.isArray(obj.lanIps) && obj.lanIps.length) lanServerIps = obj.lanIps;
          if (Array.isArray(obj.rooms)) {
            obj.rooms.forEach(r => upsertDiscoveredRoom('lan', r, 'LAN直连'));
          }
          renderLanLobbyList();
          renderWaitingRoomModal();
        } else if (obj.sys === 'room_up' && obj.room) {
          upsertDiscoveredRoom('lan', obj.room, 'LAN直连');
          renderLanLobbyList();
        } else if (obj.sys === 'room_down' && obj.roomCode) {
          discoveredLanRooms.delete(obj.roomCode);
          renderLanLobbyList();
        } else if (obj.sys === 'peer_left' && obj.peerId) {
          handlePeerDisconnected(obj.peerId);
        }
        return;
      }
      chunker.ingestRaw(ev.data);
    };

    ws.onerror = () => {};
    ws.onclose = () => {
      if (lanWs !== ws) return;
      lanWsConnected = false;
      lanWs = null;
      updateLobbyConnectionLabels();
      if (!lanWsClosedManually && isUserInLanContext()) {
        scheduleLanReconnect();
      }
    };
  }

  function sendPendingJoinRequest() {
    if (!pendingJoinRequest || currentRoom) return;
    const { code, hostPeerIdHint, charId } = pendingJoinRequest;
    if (mqttClient && mqttConnected) {
      mqttClient.subscribe(`${TOPIC_PREFIX}/room/${code}`);
    }
    const savedToken = getStoredReconnectToken(code);
    sendSignalingOnly(hostPeerIdHint || '*', {
      type: 'join_req',
      roomCode: code,
      nickname: myNickname,
      charId,
      reconnectToken: savedToken || ''
    }, code);
  }

  function clearPendingJoinRequest() {
    if (pendingJoinTimer) {
      clearTimeout(pendingJoinTimer);
      pendingJoinTimer = null;
    }
    if (pendingJoinRequest && pendingJoinRequest.retryTimer) {
      clearTimeout(pendingJoinRequest.retryTimer);
    }
    pendingJoinCode = null;
    pendingJoinRequest = null;
  }

  function armPendingJoinTimeout(code, timeoutMs = 7500) {
    if (pendingJoinTimer) clearTimeout(pendingJoinTimer);
    pendingJoinTimer = setTimeout(() => {
      if (pendingJoinCode === code && !currentRoom) {
        clearPendingJoinRequest();
        showNetToast(`⚠️ 未能连入房间 #${code}，请确认房间号正确且房间仍在线（等待中或有掉线可重连席位）。`);
      }
    }, timeoutMs);
  }

  // 初始化互联网 MQTT over WSS 信令 + 大厅频道
  function ensureMqttConnected() {
    if (mqttClient && mqttConnected) return;
    if (mqttClient) return;
    const urls = customBrokerUrl ? [customBrokerUrl, ...DEFAULT_WSS_BROKERS] : [...DEFAULT_WSS_BROKERS];
    mqttClient = new MiniMqttClient(
      urls,
      `zll_${myPeerId}_${Math.random().toString(36).slice(2, 6)}`,
      (topic, payloadStr) => {
        chunker.ingestRaw(payloadStr);
      },
      (isConn, url) => {
        mqttConnected = isConn;
        activeBrokerUrl = isConn ? url : '';
        if (isConn) {
          mqttClient.subscribe(`${TOPIC_PREFIX}/peer/${myPeerId}`);
          mqttClient.subscribe(`${TOPIC_PREFIX}/lobby/online`);
          mqttClient.subscribe(`${TOPIC_PREFIX}/lobby/lan`);
          if (currentRoom && currentRoom.roomCode) {
            mqttClient.subscribe(`${TOPIC_PREFIX}/room/${currentRoom.roomCode}`);
            if (isHost) broadcastRoomAnnouncement();
          } else if (pendingJoinRequest && pendingJoinRequest.code) {
            // 冷启动 WSS 握手刚就绪：立刻补发一次入房请求并顺延等待窗，消除海外握手 >1.1s 超时
            sendPendingJoinRequest();
            armPendingJoinTimeout(pendingJoinRequest.code, 5500);
          }
        }
        updateLobbyConnectionLabels();
      }
    );
    mqttClient.connect();
  }

  // WebRTC P2P DataChannel 建立与管理
  function closeAllRtcPeers() {
    rtcPeers.forEach(entry => {
      try { if (entry.dc) entry.dc.close(); } catch (e) {}
      try { if (entry.pc) entry.pc.close(); } catch (e) {}
    });
    rtcPeers.clear();
  }

  function closeRtcPeer(remotePeerId) {
    const entry = rtcPeers.get(remotePeerId);
    if (!entry) return;
    try { if (entry.dc) entry.dc.close(); } catch (e) {}
    try { if (entry.pc) entry.pc.close(); } catch (e) {}
    rtcPeers.delete(remotePeerId);
  }

  function initiateWebRtcToPeer(remotePeerId, createOffer) {
    if (typeof RTCPeerConnection === 'undefined' || remotePeerId === myPeerId) return null;
    let entry = rtcPeers.get(remotePeerId);
    if (entry && entry.pc && entry.pc.connectionState !== 'closed' && entry.pc.connectionState !== 'failed') {
      return entry;
    }
    closeRtcPeer(remotePeerId);

    let pc;
    try {
      pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
    } catch (e) {
      return null;
    }
    entry = { pc, dc: null, connected: false, pendingIceCandidates: [] };
    rtcPeers.set(remotePeerId, entry);

    const bindDataChannel = (dc) => {
      entry.dc = dc;
      dc.onopen = () => {
        entry.connected = true;
        renderWaitingRoomModal();
        updateInGameNetBadge();
      };
      dc.onmessage = (ev) => {
        if (typeof ev.data === 'string') chunker.ingestRaw(ev.data);
      };
      dc.onclose = () => {
        entry.connected = false;
        updateInGameNetBadge();
      };
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendSignalingOnly(remotePeerId, { type: 'rtc_ice', candidate: ev.candidate });
      }
    };

    pc.ondatachannel = (ev) => {
      if (ev.channel) bindDataChannel(ev.channel);
    };

    if (createOffer) {
      const dc = pc.createDataChannel('zll_p2p', { ordered: true });
      bindDataChannel(dc);
      pc.createOffer()
        .then(offer => pc.setLocalDescription(offer))
        .then(() => {
          sendSignalingOnly(remotePeerId, { type: 'rtc_offer', sdp: pc.localDescription });
        })
        .catch(() => {});
    }
    return entry;
  }

  async function flushPendingIceCandidates(entry) {
    if (!entry || !entry.pc || !entry.pc.remoteDescription || !Array.isArray(entry.pendingIceCandidates) || entry.pendingIceCandidates.length === 0) {
      return;
    }
    const queued = entry.pendingIceCandidates.splice(0, entry.pendingIceCandidates.length);
    for (const candidate of queued) {
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (e) {}
    }
  }

  async function handleRtcSignal(fromPeerId, payload) {
    if (typeof RTCPeerConnection === 'undefined') return;
    try {
      if (payload.type === 'rtc_offer' && payload.sdp) {
        const entry = initiateWebRtcToPeer(fromPeerId, false);
        if (!entry) return;
        await entry.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        await flushPendingIceCandidates(entry);
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        sendSignalingOnly(fromPeerId, { type: 'rtc_answer', sdp: entry.pc.localDescription });
      } else if (payload.type === 'rtc_answer' && payload.sdp) {
        const entry = rtcPeers.get(fromPeerId);
        if (entry && entry.pc && entry.pc.signalingState === 'have-local-offer') {
          await entry.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          await flushPendingIceCandidates(entry);
        }
      } else if (payload.type === 'rtc_ice' && payload.candidate) {
        let entry = rtcPeers.get(fromPeerId);
        if (!entry) {
          entry = initiateWebRtcToPeer(fromPeerId, false);
        }
        if (entry && entry.pc) {
          if (entry.pc.remoteDescription && entry.pc.remoteDescription.type) {
            await entry.pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
          } else {
            if (!Array.isArray(entry.pendingIceCandidates)) entry.pendingIceCandidates = [];
            if (entry.pendingIceCandidates.length < 64) {
              entry.pendingIceCandidates.push(payload.candidate);
            }
          }
        }
      }
    } catch (e) {}
  }

  // 发送仅走信令通道的数据（用于 WebRTC 握手和入房请求）
  function sendSignalingOnly(targetPeerId, payload, roomCodeForTopic = null) {
    const env = {
      from: myPeerId,
      to: targetPeerId || '*',
      roomCode: roomCodeForTopic || (currentRoom ? currentRoom.roomCode : null),
      ts: Date.now(),
      payload
    };
    const frames = chunker.makeFrames(env);
    frames.forEach(raw => {
      if (bcChannel) {
        try { bcChannel.postMessage(raw); } catch (e) {}
      }
      if (lanWsConnected && lanWs && lanWs.readyState === WebSocket.OPEN) {
        try { lanWs.send(raw); } catch (e) {}
      }
      if (mqttConnected && mqttClient) {
        if (targetPeerId && targetPeerId !== '*') {
          mqttClient.publish(`${TOPIC_PREFIX}/peer/${targetPeerId}`, raw);
        } else if (env.roomCode) {
          mqttClient.publish(`${TOPIC_PREFIX}/room/${env.roomCode}`, raw);
        }
      }
    });
  }

  // 发送可靠游戏/房间数据包（优先走低延迟直连：BroadcastChannel / LAN WS / WebRTC P2P DataChannel，未就绪时自动走 MQTT 信令保底）
  function sendToPeer(targetPeerId, payload) {
    if (!targetPeerId || targetPeerId === myPeerId) return;
    const env = {
      from: myPeerId,
      to: targetPeerId,
      roomCode: currentRoom ? currentRoom.roomCode : null,
      ts: Date.now(),
      payload
    };
    const frames = chunker.makeFrames(env);
    const rtc = rtcPeers.get(targetPeerId);
    const hasOpenDc = !!(rtc && rtc.dc && rtc.dc.readyState === 'open');
    const isSameMachineBcPeer = !!(bcChannel && bcKnownPeers.has(targetPeerId));

    frames.forEach(raw => {
      let sentFast = false;
      if (bcChannel && (isSameMachineBcPeer || (currentRoom && currentRoom.netType === 'lan'))) {
        try {
          bcChannel.postMessage(raw);
          if (isSameMachineBcPeer) sentFast = true;
        } catch (e) {}
      }
      if (currentRoom && currentRoom.netType === 'lan' && lanWsConnected && lanWs && lanWs.readyState === WebSocket.OPEN) {
        try { lanWs.send(raw); sentFast = true; } catch (e) {}
      }
      if (hasOpenDc) {
        try { rtc.dc.send(raw); sentFast = true; } catch (e) {}
      }
      // 若尚未命中同机 BroadcastChannel / LAN WS / WebRTC P2P 直连，则通过 MQTT 点对点信箱保底送达
      if (!sentFast && mqttConnected && mqttClient) {
        mqttClient.publish(`${TOPIC_PREFIX}/peer/${targetPeerId}`, raw);
      }
    });
  }

  // 向房间内除自己以外的所有在线真人成员广播数据包
  function broadcastToRoom(payload, excludePeerId = null) {
    if (!currentRoom) return;
    const targets = new Set();
    currentRoom.seats.forEach(s => {
      if (s.occupied && !s.isAI && !s.disconnected && !s.aiControlled && s.peerId && s.peerId !== myPeerId && s.peerId !== excludePeerId) {
        targets.add(s.peerId);
      }
    });
    targets.forEach(pid => sendToPeer(pid, payload));
  }

  // 客机发给房主（如果自己就是房主则直接本地处理并广播）
  function sendToHostOrBroadcast(payload) {
    if (!currentRoom) return false;
    if (isHost) {
      broadcastToRoom(payload);
      return true;
    }
    sendToPeer(currentRoom.hostPeerId, payload);
    return true;
  }

  // =========================================================================
  // 5. 房间信令、大厅广播与局内指令分发
  // =========================================================================
  function handleEnvelope(env) {
    if (!env || !env.from || env.from === myPeerId) return;
    if (env.to && env.to !== '*' && env.to !== myPeerId) return;

    peerLastSeen.set(env.from, Date.now());
    const p = env.payload;
    if (!p || !p.type) return;

    // 1) WebRTC P2P 信令握手
    if (p.type === 'rtc_offer' || p.type === 'rtc_answer' || p.type === 'rtc_ice') {
      handleRtcSignal(env.from, p);
      return;
    }

    // 2) 大厅房间卡片发现与撤销
    if (p.type === 'lobby_room_up' && p.room) {
      upsertDiscoveredRoom(p.room.netType === 'lan' ? 'lan' : 'online', p.room);
      return;
    }
    if (p.type === 'lobby_room_down' && p.roomCode) {
      discoveredOnlineRooms.delete(p.roomCode);
      discoveredLanRooms.delete(p.roomCode);
      renderOnlineLobbyList();
      renderLanLobbyList();
      return;
    }
    if (p.type === 'lobby_discover_req') {
      if (isHost && currentRoom && currentRoom.status === 'waiting') {
        broadcastRoomAnnouncement();
      }
      return;
    }

    // 3) 延迟探测 Ping / Pong
    if (p.type === 'net_ping') {
      sendToPeer(env.from, { type: 'net_pong', sentTs: p.sentTs });
      return;
    }
    if (p.type === 'net_pong' && typeof p.sentTs === 'number') {
      const rtt = Math.max(1, Date.now() - p.sentTs);
      if (currentRoom) {
        const seat = currentRoom.seats.find(s => s.peerId === env.from);
        if (seat) seat.rttMs = rtt;
        if (!isHost && env.from === currentRoom.hostPeerId) {
          currentRoom.myRttMs = rtt;
        }
        updateInGameNetBadge();
        renderWaitingRoomModal();
      }
      return;
    }

    // 4) 客机申请加入房间（房主处理）
    if (p.type === 'join_req') {
      if (!isHost || !currentRoom || p.roomCode !== currentRoom.roomCode) return;
      handleGuestJoinRequest(env.from, p);
      return;
    }

    // 5) 房主回复加入结果（客机处理，支持开局前入房与对局中掉线无感重连）
    if (p.type === 'join_ack') {
      clearPendingJoinRequest();
      if (!p.ok) {
        showNetToast(`⚠️ 无法加入房间：${p.reason || '房间已满或已开局'}`);
        return;
      }
      isHost = false;
      currentRoom = p.room;
      if (p.reconnectToken && currentRoom && currentRoom.roomCode) {
        saveStoredReconnectToken(currentRoom.roomCode, p.reconnectToken);
      }
      if (currentRoom && currentRoom.hostPeerId) {
        peerLastSeen.set(currentRoom.hostPeerId, Date.now());
      }
      if (mqttClient && currentRoom.roomCode) {
        mqttClient.subscribe(`${TOPIC_PREFIX}/room/${currentRoom.roomCode}`);
      }
      closeModalSafe('modal-online-lobby');
      closeModalSafe('modal-lan-lobby');
      closeModalSafe('modal-wizard');

      if (p.reconnected && currentRoom.status === 'playing') {
        currentMatchSeed = typeof p.matchSeed === 'number' ? p.matchSeed : 0;
        lastCustomMapProject = p.customMapProject || null;
        offlineBannerCollapsed = false;
        startRoomHeartbeat();
        launchMultiplayerMatchClient(currentMatchSeed, lastCustomMapProject);
        if (typeof p.rngState === 'number') {
          MatchRNG.setState(p.rngState);
        }
        if (p.snapshot) {
          applyIncomingStateSnapshot(p.snapshot, env.from, typeof p.seatIdx === 'number' ? p.seatIdx : (getMySeat()?.seatIdx ?? -1), p.rngState);
        }
        if (p.matchPaused) {
          const pInfo = p.pauseInfo || {};
          applyMatchPauseState(true, pInfo.byNickname || '房主', pInfo.reason || '等待玩家重连', true, false, !!pInfo.hadOfflineAtPause);
        } else {
          applyMatchPauseState(false, '', '', false, true);
        }
        updateInGameNetBadge();
        renderOfflineBanner();
        renderPauseOverlay();
        showNetToast(`🔄 重连成功！已为你同步最新对局进度并收回 ${(typeof p.seatIdx === 'number' ? p.seatIdx + 1 : 1)}P 控制权！`);
        return;
      }

      openWaitingRoomModal();
      startRoomHeartbeat();
      showNetToast(`🎉 成功加入【${currentRoom.roomName}】！可在席位上挑选你的出战角色。`);
      return;
    }

    // 以下消息必须属于当前所在房间
    if (!currentRoom || (env.roomCode && env.roomCode !== currentRoom.roomCode)) return;

    // 6) 房间状态同步 / 客机更新角色或准备状态 / 聊天 / 离开
    if (p.type === 'room_state' && p.room) {
      if (!isHost && env.from === currentRoom.hostPeerId) {
        currentRoom = p.room;
        // 仅在等待阶段检查是否被房主移出，对局中绝不误踢
        if (currentRoom.status === 'waiting') {
          const stillIn = currentRoom.seats.some(s => s.peerId === myPeerId);
          if (!stillIn) {
            leaveCurrentRoom(true);
            showNetToast('⚠️ 你已被房主移出房间。');
            return;
          }
          renderWaitingRoomModal();
        } else {
          updateInGameNetBadge();
          renderOfflineBanner();
          renderPauseOverlay();
        }
      }
      return;
    }

    if (p.type === 'guest_update' && isHost) {
      const seat = currentRoom.seats.find(s => s.peerId === env.from);
      if (!seat) return;
      if (typeof p.ready === 'boolean') seat.ready = p.ready;
      if (p.nickname) {
        seat.nickname = String(p.nickname).trim().slice(0, 12) || seat.nickname;
        seat.lastNickname = seat.nickname;
      }
      if (p.charId && window.GLOBAL_CHIBI_ROSTER && window.GLOBAL_CHIBI_ROSTER.some(c => c.id === p.charId)) {
        seat.charId = p.charId;
      }
      syncRoomStateToAll();
      return;
    }

    if (p.type === 'room_chat') {
      if (isHost) {
        broadcastToRoom(p, env.from);
      }
      appendRoomChatLine(p.sender || '玩家', p.text || '');
      return;
    }

    if (p.type === 'peer_leave_room') {
      handlePeerDisconnected(env.from);
      return;
    }

    if (p.type === 'room_closed') {
      if (!isHost && env.from === currentRoom.hostPeerId) {
        const wasPlaying = (currentRoom.status === 'playing');
        if (wasPlaying) {
          // 对局已开始时绝不踢人回大厅：改由房主掉线顺位接管流程无缝延续对局
          handlePeerDisconnected(env.from);
          return;
        }
        leaveCurrentRoom(true);
        showNetToast('⚠️ 房主已解散该联机房间。');
      }
      return;
    }

    // 7) 房主下发开局指令！
    if (p.type === 'match_start' && !isHost && env.from === currentRoom.hostPeerId) {
      currentRoom = p.room;
      currentRoom.status = 'playing';
      currentMatchSeed = typeof p.matchSeed === 'number' ? p.matchSeed : 0;
      lastCustomMapProject = p.customMapProject || null;
      peerLastSeen.set(currentRoom.hostPeerId, Date.now());
      resetPauseStateSilent();
      launchMultiplayerMatchClient(p.matchSeed, p.customMapProject || null);
      return;
    }

    // 8) 局内游戏实时同步事件（如果房主收到客机的局内操作，自动转发给其他客机并本地执行）
    if (p.type === 'game_cmd') {
      if (isHost) {
        broadcastToRoom(p, env.from);
      }
      if (typeof p.rngState === 'number') {
        MatchRNG.setState(p.rngState);
      }
      const handler = gameHandlers[p.mode];
      if (typeof handler === 'function') {
        handler(p.action, p.data || {}, env.from);
      }
      return;
    }

    // 9) 席位掉线转为 AI 接管通知 / 房主顺位迁移通知
    if (p.type === 'seat_ai_takeover' && typeof p.seatIdx === 'number') {
      const prevSeat = currentRoom.seats[p.seatIdx];
      const alreadyOffline = !!(prevSeat && prevSeat.disconnected);
      if (p.room && Array.isArray(p.room.seats)) {
        currentRoom = p.room;
        isHost = (currentRoom.hostPeerId === myPeerId);
        if (currentRoom.hostPeerId) peerLastSeen.set(currentRoom.hostPeerId, Date.now());
      } else if (prevSeat) {
        prevSeat.occupied = true;
        prevSeat.disconnected = true;
        prevSeat.aiControlled = true;
        prevSeat.aiTakeover = true;
        prevSeat.isAI = true;
        prevSeat.lastNickname = p.nickname || prevSeat.lastNickname || prevSeat.nickname || `${p.seatIdx + 1}P`;
        prevSeat.originalPeerId = prevSeat.originalPeerId || prevSeat.peerId;
        prevSeat.peerId = null;
        prevSeat.disconnectedAt = Date.now();
      }
      if (!alreadyOffline) {
        applyInGameSeatTakeover(
          p.seatIdx,
          p.nickname || '离线玩家',
          !!p.isHostMigrated,
          typeof p.newHostSeatIdx === 'number' ? p.newHostSeatIdx : getHostSeatIdx()
        );
      } else {
        updateInGameNetBadge();
        renderOfflineBanner();
        renderPauseOverlay();
      }
      return;
    }

    if (p.type === 'host_migrated' && p.room) {
      const oldIdx = typeof p.oldHostSeatIdx === 'number' ? p.oldHostSeatIdx : 0;
      const prevSeat = currentRoom.seats[oldIdx];
      const alreadyOffline = !!(prevSeat && prevSeat.disconnected);
      currentRoom = p.room;
      isHost = (currentRoom.hostPeerId === myPeerId);
      if (currentRoom.hostPeerId) peerLastSeen.set(currentRoom.hostPeerId, Date.now());
      if (!alreadyOffline) {
        applyInGameSeatTakeover(
          oldIdx,
          p.oldNick || '原房主',
          true,
          typeof p.newHostSeatIdx === 'number' ? p.newHostSeatIdx : getHostSeatIdx()
        );
      } else {
        updateInGameNetBadge();
        renderOfflineBanner();
        renderPauseOverlay();
      }
      return;
    }

    // 10) 掉线玩家重连归队通知
    if (p.type === 'seat_reconnected' && typeof p.seatIdx === 'number') {
      if (p.room && Array.isArray(p.room.seats)) {
        currentRoom = p.room;
        isHost = (currentRoom.hostPeerId === myPeerId);
      } else {
        const seat = currentRoom.seats[p.seatIdx];
        if (seat) {
          seat.occupied = true;
          seat.disconnected = false;
          seat.aiControlled = false;
          seat.aiTakeover = false;
          seat.isAI = false;
          seat.peerId = p.peerId || seat.originalPeerId;
          seat.originalPeerId = seat.peerId;
          if (p.nickname) {
            seat.nickname = p.nickname;
            seat.lastNickname = p.nickname;
          }
          seat.disconnectedAt = 0;
        }
      }
      if (p.peerId) peerLastSeen.set(p.peerId, Date.now());
      applyInGameSeatReconnected(p.seatIdx, p.nickname || '玩家', p.peerId || '');
      return;
    }

    // 11) 主持端下发的完整状态快照同步
    if (p.type === 'state_snapshot_apply' && p.snapshot) {
      if (p.room && Array.isArray(p.room.seats)) {
        currentRoom = p.room;
        isHost = (currentRoom.hostPeerId === myPeerId);
      }
      if (typeof p.rngState === 'number') {
        MatchRNG.setState(p.rngState);
      }
      applyIncomingStateSnapshot(p.snapshot, env.from, typeof p.seatIdx === 'number' ? p.seatIdx : (getMySeat()?.seatIdx ?? -1), p.rngState);
      return;
    }

    // 12) 全员联机暂停 / 恢复同步协议
    if (p.type === 'match_pause') {
      if (isHost) {
        broadcastToRoom(p, env.from);
      }
      applyMatchPauseState(!!p.paused, p.byNickname || '玩家', p.reason || '');
      return;
    }
  }

  function handleGuestJoinRequest(guestPeerId, req) {
    // 情况 A：对局已开始 -> 仅允许原玩家凭 peerId / reconnectToken（或单掉线席位且昵称一致）认领席位，防陌生人劫持
    if (currentRoom.status === 'playing') {
      const reqNick = String(req.nickname || '').trim();
      const reqToken = typeof req.reconnectToken === 'string' ? req.reconnectToken.trim() : '';
      const reqTokenHash = reqToken ? hashReconnectToken(reqToken) : '';
      const offlineSeats = currentRoom.seats.filter(s => s && s.disconnected);
      let matchedSeat = null;

      if (offlineSeats.length > 0) {
        // 1) 强校验优先：匹配原 peerId
        matchedSeat = offlineSeats.find(s => s.originalPeerId && s.originalPeerId === guestPeerId) || null;
        // 2) 强校验次优：匹配房间下发过的 reconnectToken 哈希
        if (!matchedSeat && reqTokenHash) {
          matchedSeat = offlineSeats.find(s =>
            (s.reconnectTokenHash && s.reconnectTokenHash === reqTokenHash) ||
            (s.reconnectToken && s.reconnectToken === reqToken)
          ) || null;
        }
        // 3) 温和兼容：仅当房内恰好只剩这 1 个掉线席位且昵称完全一致时允许认领（严禁任意陌生人凭 6 位房码抢占）
        if (!matchedSeat && offlineSeats.length === 1 && reqNick) {
          const onlySeat = offlineSeats[0];
          const lastN = (onlySeat.lastNickname || '').trim().toLowerCase();
          const curN = (onlySeat.nickname || '').trim().toLowerCase();
          const reqLower = reqNick.toLowerCase();
          if ((lastN && lastN === reqLower) || (curN && curN === reqLower)) {
            matchedSeat = onlySeat;
          }
        }
      } else {
        // 兼容静默刷新：心跳尚未超时前同 peerId 或同 reconnectToken 直接重连回原席位
        matchedSeat = currentRoom.seats.find(s =>
          s && s.occupied && !s.isAI && (
            s.peerId === guestPeerId ||
            (reqTokenHash && (
              (s.reconnectTokenHash && s.reconnectTokenHash === reqTokenHash) ||
              (s.reconnectToken && s.reconnectToken === reqToken)
            ))
          )
        ) || null;
      }

      if (!matchedSeat) {
        sendSignalingOnly(guestPeerId, {
          type: 'join_ack',
          ok: false,
          reason: offlineSeats.length > 0
            ? '重连校验未通过：仅允许原玩家凭重连凭证或一致身份认领对应掉线席位'
            : '该房间对局已经开始且暂无掉线席位可重连'
        });
        return;
      }

      const restoredNick = reqNick
        ? reqNick.slice(0, 12)
        : (matchedSeat.lastNickname || matchedSeat.nickname || `${matchedSeat.seatIdx + 1}P`);

      const refreshedToken = generateReconnectToken();
      matchedSeat.occupied = true;
      matchedSeat.disconnected = false;
      matchedSeat.aiControlled = false;
      matchedSeat.aiTakeover = false;
      matchedSeat.isAI = false;
      matchedSeat.peerId = guestPeerId;
      matchedSeat.originalPeerId = guestPeerId;
      matchedSeat.reconnectTokenHash = hashReconnectToken(refreshedToken);
      hostSeatRawTokens.set(matchedSeat.seatIdx, refreshedToken);
      matchedSeat.nickname = restoredNick;
      matchedSeat.lastNickname = restoredNick;
      matchedSeat.ready = true;
      matchedSeat.rttMs = 12;
      matchedSeat.disconnectedAt = 0;

      // 通过各模式注册的 snapshotProvider 抓取当前最新完整对局快照
      let snapshot = null;
      const provider = snapshotProviders[currentRoom.mode];
      if (typeof provider === 'function') {
        try {
          snapshot = provider();
        } catch (e) {
          console.warn('[MultiplayerApp] snapshotProvider failed:', e);
        }
      }

      peerLastSeen.set(guestPeerId, Date.now());
      sendSignalingOnly(guestPeerId, {
        type: 'join_ack',
        ok: true,
        reconnected: true,
        seatIdx: matchedSeat.seatIdx,
        reconnectToken: refreshedToken,
        room: currentRoom,
        matchSeed: currentMatchSeed,
        rngState: MatchRNG.getState(),
        customMapProject: lastCustomMapProject,
        snapshot,
        matchPaused,
        pauseInfo
      });

      // 建立 WebRTC P2P 直连并通知全员该席位已重连归队
      initiateWebRtcToPeer(guestPeerId, true);
      broadcastToRoom({
        type: 'seat_reconnected',
        seatIdx: matchedSeat.seatIdx,
        nickname: restoredNick,
        peerId: guestPeerId,
        room: currentRoom
      }, guestPeerId);
      applyInGameSeatReconnected(matchedSeat.seatIdx, restoredNick, guestPeerId);
      return;
    }

    // 情况 B：等待大厅阶段常规入房
    if (currentRoom.status !== 'waiting') {
      sendSignalingOnly(guestPeerId, { type: 'join_ack', ok: false, reason: '该房间状态不可加入' });
      return;
    }
    let existing = currentRoom.seats.find(s => s.peerId === guestPeerId);
    let issuedToken = existing ? (hostSeatRawTokens.get(existing.seatIdx) || '') : '';
    if (!existing) {
      const freeSeat = currentRoom.seats.find(s => !s.occupied);
      if (!freeSeat) {
        sendSignalingOnly(guestPeerId, { type: 'join_ack', ok: false, reason: '房间席位已满' });
        return;
      }
      // 优先使用客机自己选的角色；若与房内已有真人撞车，则自动挑一个空闲角色（客机进房后仍可自由换）
      const usedChars = new Set(currentRoom.seats.filter(s => s.occupied).map(s => s.charId));
      let assignedChar = req.charId || 'char2';
      if (usedChars.has(assignedChar) && window.GLOBAL_CHIBI_ROSTER) {
        const unused = window.GLOBAL_CHIBI_ROSTER.find(c => !usedChars.has(c.id));
        if (unused) assignedChar = unused.id;
      }
      const cleanNick = (req.nickname || '玩家').slice(0, 12);
      issuedToken = generateReconnectToken();
      freeSeat.occupied = true;
      freeSeat.isAI = false;
      freeSeat.aiTakeover = false;
      freeSeat.disconnected = false;
      freeSeat.aiControlled = false;
      freeSeat.peerId = guestPeerId;
      freeSeat.originalPeerId = guestPeerId;
      freeSeat.reconnectTokenHash = hashReconnectToken(issuedToken);
      hostSeatRawTokens.set(freeSeat.seatIdx, issuedToken);
      freeSeat.nickname = cleanNick;
      freeSeat.lastNickname = cleanNick;
      freeSeat.charId = assignedChar;
      freeSeat.ready = true;
      freeSeat.rttMs = 12;
      freeSeat.disconnectedAt = 0;
      existing = freeSeat;
      appendRoomChatLine('系统', `🎉 【${freeSeat.nickname}】加入了房间（${freeSeat.seatIdx + 1}P 席位）！`);
    } else if (!issuedToken) {
      issuedToken = generateReconnectToken();
      existing.reconnectTokenHash = hashReconnectToken(issuedToken);
      hostSeatRawTokens.set(existing.seatIdx, issuedToken);
    }

    peerLastSeen.set(guestPeerId, Date.now());
    sendSignalingOnly(guestPeerId, { type: 'join_ack', ok: true, room: currentRoom, reconnectToken: issuedToken });
    // 发起 WebRTC P2P 直连握手
    initiateWebRtcToPeer(guestPeerId, true);
    syncRoomStateToAll();
    broadcastRoomAnnouncement();
  }

  function getHostSeatIdx() {
    if (!currentRoom || !Array.isArray(currentRoom.seats)) return -1;
    const hs = currentRoom.seats.find(s => s && s.isHost && !s.disconnected)
      || currentRoom.seats.find(s => s && s.peerId && s.peerId === currentRoom.hostPeerId);
    return hs ? hs.seatIdx : -1;
  }

  function handleHostDisconnectedInGame(oldHostPeerId) {
    if (!currentRoom || currentRoom.status !== 'playing') return;
    const oldHostSeat = currentRoom.seats.find(s => s && (s.isHost || (oldHostPeerId && (s.peerId === oldHostPeerId || s.originalPeerId === oldHostPeerId))));
    const oldHostSeatIdx = oldHostSeat ? oldHostSeat.seatIdx : 0;
    const oldNick = oldHostSeat
      ? (oldHostSeat.lastNickname || oldHostSeat.nickname || `${oldHostSeatIdx + 1}P`)
      : '原房主';

    if (oldHostSeat) {
      if (oldHostSeat.disconnected && oldHostSeat.aiControlled && !oldHostSeat.isHost) {
        return; // 已完成过迁移，防重复触发
      }
      oldHostSeat.occupied = true;
      oldHostSeat.disconnected = true;
      oldHostSeat.aiControlled = true;
      oldHostSeat.aiTakeover = true;
      oldHostSeat.isAI = true;
      oldHostSeat.isHost = false;
      oldHostSeat.lastNickname = oldNick;
      oldHostSeat.nickname = oldNick;
      oldHostSeat.originalPeerId = oldHostSeat.originalPeerId || oldHostSeat.peerId || oldHostPeerId || null;
      oldHostSeat.peerId = null;
      oldHostSeat.disconnectedAt = Date.now();
    }

    // 在剩余在线真人玩家中按 seatIdx 顺位选举新代理房主（若只剩本机 1 位在线真人，则本机直接接任代理主持）
    const onlineHumans = currentRoom.seats
      .filter(s => s && s.occupied && !s.disconnected && !s.aiControlled && !s.isAI && s.peerId && s.peerId !== oldHostPeerId)
      .sort((a, b) => a.seatIdx - b.seatIdx);

    let newHostSeat = onlineHumans[0] || getMySeat() || null;
    if (newHostSeat) {
      currentRoom.seats.forEach(s => { if (s) s.isHost = (s.seatIdx === newHostSeat.seatIdx); });
      currentRoom.hostPeerId = newHostSeat.peerId || myPeerId;
    }

    const newHostSeatIdx = newHostSeat ? newHostSeat.seatIdx : -1;
    const becameHost = !!(newHostSeat && newHostSeat.peerId === myPeerId);
    isHost = becameHost;

    if (becameHost) {
      if (mqttClient && mqttConnected && currentRoom.roomCode) {
        mqttClient.subscribe(`${TOPIC_PREFIX}/room/${currentRoom.roomCode}`);
      }
      onlineHumans.forEach(s => {
        if (s.peerId && s.peerId !== myPeerId) {
          peerLastSeen.set(s.peerId, Date.now());
          initiateWebRtcToPeer(s.peerId, true);
        }
      });
      startRoomHeartbeat();
      broadcastToRoom({
        type: 'host_migrated',
        oldHostSeatIdx,
        oldNick,
        newHostSeatIdx,
        newHostPeerId: myPeerId,
        room: currentRoom
      });
    } else if (newHostSeat && newHostSeat.peerId) {
      peerLastSeen.set(newHostSeat.peerId, Date.now());
    }

    applyInGameSeatTakeover(oldHostSeatIdx, oldNick, true, newHostSeatIdx);
  }

  function handlePeerDisconnected(peerId) {
    if (!currentRoom || !peerId) return;
    closeRtcPeer(peerId);

    // 客机检测到房主掉线
    if (!isHost && peerId === currentRoom.hostPeerId) {
      if (currentRoom.status === 'playing') {
        // 对局已开始：绝不踢人回大厅！自动顺位选举新代理房主，原房主席位由 AI 临时接管并保留重连名额
        handleHostDisconnectedInGame(peerId);
        return;
      }
      // 等待大厅阶段房主断开：退回大厅
      leaveCurrentRoom(true);
      showNetToast('⚠️ 与房主的连接已断开。');
      return;
    }

    // 房主检测到普通玩家掉线
    if (isHost) {
      const seat = currentRoom.seats.find(s => s && s.occupied && s.peerId === peerId);
      if (!seat || seat.disconnected) return;
      const oldNick = seat.lastNickname || seat.nickname || `${seat.seatIdx + 1}P`;
      if (currentRoom.status === 'waiting') {
        resetSeatToEmptyAI(seat);
        appendRoomChatLine('系统', `👋 【${oldNick}】离开了准备房间。`);
        syncRoomStateToAll();
        broadcastRoomAnnouncement();
      } else {
        // 对局进行中掉线：保留该玩家席位与重连名额，标记为临时 AI 接管，绝不判负结束对局！
        seat.occupied = true;
        seat.disconnected = true;
        seat.aiControlled = true;
        seat.aiTakeover = true;
        seat.isAI = true;
        seat.lastNickname = oldNick;
        seat.nickname = oldNick;
        seat.originalPeerId = seat.originalPeerId || seat.peerId || peerId;
        seat.peerId = null;
        seat.disconnectedAt = Date.now();

        const hostSeatIdx = getHostSeatIdx();
        broadcastToRoom({
          type: 'seat_ai_takeover',
          seatIdx: seat.seatIdx,
          nickname: oldNick,
          isHostMigrated: false,
          newHostSeatIdx: hostSeatIdx,
          room: currentRoom
        });
        applyInGameSeatTakeover(seat.seatIdx, oldNick, false, hostSeatIdx);
      }
    }
  }

  function applyInGameSeatTakeover(seatIdx, oldNick, isHostMigrated = false, newHostSeatIdx = -1) {
    if (!currentRoom) return;
    offlineBannerCollapsed = false;
    if (isHostMigrated) {
      const mySeat = getMySeat();
      const iAmNewHost = !!(mySeat && mySeat.seatIdx === newHostSeatIdx);
      const newHostSeat = currentRoom.seats[newHostSeatIdx];
      showNetToast(iAmNewHost
        ? `👑 原房主【${oldNick}】已掉线，已自动由你（${newHostSeatIdx + 1}P）接管代理主持，原席位暂由 AI 代打直至重连！`
        : `👑 原房主【${oldNick}】已掉线，已顺位由 ${newHostSeatIdx + 1}P【${newHostSeat ? newHostSeat.nickname : '代理房主'}】接管主持，原席位暂由 AI 代打！`
      );
    } else {
      showNetToast(`🤖 【${oldNick}】已掉线，当前由 AI 临时接管直至重连！`);
    }

    const payload = {
      seatIdx,
      nickname: oldNick,
      isHostMigrated: !!isHostMigrated
    };
    if (isHostMigrated) {
      payload.newHostSeatIdx = newHostSeatIdx;
    }

    const handler = gameHandlers[currentRoom.mode];
    if (typeof handler === 'function') {
      try {
        handler('__seat_ai_takeover__', payload, 'system');
      } catch (e) {
        console.warn('[MultiplayerApp] __seat_ai_takeover__ handler error:', e);
      }
    }
    updateInGameNetBadge();
    renderOfflineBanner();
    renderPauseOverlay();
  }

  function applyInGameSeatReconnected(seatIdx, nickname, peerId) {
    if (!currentRoom) return;
    showNetToast(`🎉 【${nickname}】已重连归队，收回 ${seatIdx + 1}P 控制权！`);
    const handler = gameHandlers[currentRoom.mode];
    if (typeof handler === 'function') {
      try {
        handler('__seat_reconnected__', { seatIdx, nickname, peerId }, 'system');
      } catch (e) {
        console.warn('[MultiplayerApp] __seat_reconnected__ handler error:', e);
      }
    }
    updateInGameNetBadge();
    renderOfflineBanner();
    renderPauseOverlay();
  }

  function applyIncomingStateSnapshot(snapshot, fromPeerId, seatIdx, rngState) {
    if (!currentRoom || !snapshot) return;
    const handler = gameHandlers[currentRoom.mode];
    if (typeof handler !== 'function') return;
    const payload = (typeof snapshot === 'object' && !Array.isArray(snapshot))
      ? Object.assign({}, snapshot, { snapshot, room: currentRoom, seatIdx, rngState })
      : { snapshot, room: currentRoom, seatIdx, rngState };
    try {
      handler('__state_snapshot_apply__', payload, fromPeerId || 'system');
    } catch (e) {
      console.warn('[MultiplayerApp] __state_snapshot_apply__ handler error:', e);
    }
  }

  function resetPauseStateSilent() {
    matchPaused = false;
    pauseInfo = { paused: false, byNickname: '', reason: '', pausedAt: 0, hadOfflineAtPause: false };
    offlineBannerCollapsed = false;
    renderOfflineBanner();
    renderPauseOverlay();
  }

  function applyMatchPauseState(paused, byNickname, reason, forceDispatch = false, silentToast = false, hadOfflineHint = false) {
    const nextPaused = !!paused;
    const changed = (matchPaused !== nextPaused);
    matchPaused = nextPaused;
    if (nextPaused) {
      pauseInfo = {
        paused: true,
        byNickname: byNickname || '玩家',
        reason: reason || '玩家发起暂停',
        pausedAt: Date.now(),
        hadOfflineAtPause: hadOfflineHint || getOfflineSeats().length > 0
      };
    } else {
      pauseInfo = {
        paused: false,
        byNickname: byNickname || '',
        reason: reason || '',
        pausedAt: 0,
        hadOfflineAtPause: false
      };
    }

    if ((changed || forceDispatch) && currentRoom && currentRoom.status === 'playing') {
      const handler = gameHandlers[currentRoom.mode];
      if (typeof handler === 'function') {
        try {
          handler('__match_paused__', {
            paused: nextPaused,
            byNickname: byNickname || '玩家',
            reason: reason || ''
          }, 'system');
        } catch (e) {
          console.warn('[MultiplayerApp] __match_paused__ handler error:', e);
        }
      }
      if (!silentToast) {
        showNetToast(nextPaused
          ? `⏸️ 【${byNickname || '玩家'}】暂停了联机对局${reason ? '（' + reason + '）' : ''}`
          : `▶️ 【${byNickname || '玩家'}】恢复了联机对局，继续战斗！`
        );
      }
    }

    updateInGameNetBadge();
    renderOfflineBanner();
    renderPauseOverlay();
  }

  function requestPause(paused, reason = '') {
    if (!currentRoom || currentRoom.status !== 'playing') return false;
    const nextPaused = !!paused;
    const mySeat = getMySeat();
    const byNick = (mySeat && mySeat.nickname) || myNickname || '玩家';
    const finalReason = reason || (nextPaused
      ? (getOfflineSeats().length > 0 ? '等待掉线玩家重连' : '玩家发起暂停')
      : '玩家恢复对局');
    const pkt = {
      type: 'match_pause',
      paused: nextPaused,
      byNickname: byNick,
      reason: finalReason,
      ts: Date.now()
    };
    applyMatchPauseState(nextPaused, byNick, finalReason);
    sendToHostOrBroadcast(pkt);
    return true;
  }

  function isMatchPaused() {
    return !!(currentRoom && currentRoom.status === 'playing' && matchPaused);
  }

  function isSeatOfflineAI(seatIdx) {
    if (!currentRoom || !Array.isArray(currentRoom.seats)) return false;
    const s = currentRoom.seats[seatIdx];
    return !!(s && s.disconnected && s.aiControlled);
  }

  function getOfflineSeats() {
    if (!currentRoom || !Array.isArray(currentRoom.seats)) return [];
    return currentRoom.seats
      .filter(s => s && s.disconnected)
      .map(s => ({
        seatIdx: s.seatIdx,
        nickname: s.lastNickname || s.nickname || `${s.seatIdx + 1}P`,
        lastNickname: s.lastNickname || s.nickname || `${s.seatIdx + 1}P`,
        charId: s.charId,
        originalPeerId: s.originalPeerId || null,
        aiControlled: !!s.aiControlled,
        disconnectedAt: s.disconnectedAt || 0
      }));
  }

  function simulatePeerDisconnectForTest(seatIdx) {
    if (!currentRoom || currentRoom.status !== 'playing') {
      return { ok: false, reason: 'not_in_multiplayer_match' };
    }
    let targetSeat = null;
    if (typeof seatIdx === 'number' && currentRoom.seats[seatIdx]) {
      targetSeat = currentRoom.seats[seatIdx];
    } else {
      targetSeat = currentRoom.seats.find(s => s && s.occupied && !s.disconnected && s.peerId && s.peerId !== myPeerId)
        || currentRoom.seats.find(s => s && !s.disconnected && s.seatIdx !== (getMySeat()?.seatIdx ?? -1))
        || currentRoom.seats[0];
    }
    if (!targetSeat) return { ok: false, reason: 'invalid_seat' };

    const targetIdx = targetSeat.seatIdx;
    const targetNick = targetSeat.lastNickname || targetSeat.nickname || `${targetIdx + 1}P`;
    const wasHostSeat = !!targetSeat.isHost;

    if (wasHostSeat) {
      if (!isHost) {
        handleHostDisconnectedInGame(targetSeat.peerId || currentRoom.hostPeerId);
      } else {
        // 本机即是房主时模拟房主掉线：若有其他在线真人则顺位迁移；否则保持本机代理权限并标记席位掉线 AI 接管
        const otherOnline = currentRoom.seats
          .filter(s => s && s.occupied && !s.disconnected && !s.isAI && s.peerId && s.peerId !== myPeerId)
          .sort((a, b) => a.seatIdx - b.seatIdx);
        targetSeat.occupied = true;
        targetSeat.disconnected = true;
        targetSeat.aiControlled = true;
        targetSeat.aiTakeover = true;
        targetSeat.isAI = true;
        targetSeat.lastNickname = targetNick;
        targetSeat.nickname = targetNick;
        targetSeat.originalPeerId = targetSeat.originalPeerId || targetSeat.peerId || myPeerId;
        targetSeat.peerId = null;
        targetSeat.disconnectedAt = Date.now();

        let newHostSeatIdx = targetIdx;
        if (otherOnline.length > 0) {
          targetSeat.isHost = false;
          otherOnline[0].isHost = true;
          currentRoom.hostPeerId = otherOnline[0].peerId;
          newHostSeatIdx = otherOnline[0].seatIdx;
          isHost = false;
          broadcastToRoom({
            type: 'host_migrated',
            oldHostSeatIdx: targetIdx,
            oldNick: targetNick,
            newHostSeatIdx,
            newHostPeerId: otherOnline[0].peerId,
            room: currentRoom
          });
        }
        applyInGameSeatTakeover(targetIdx, targetNick, true, newHostSeatIdx);
      }
      return {
        ok: true,
        seatIdx: targetIdx,
        nickname: targetNick,
        isHostMigrated: true,
        newHostSeatIdx: getHostSeatIdx(),
        offlineSeats: getOfflineSeats()
      };
    }

    targetSeat.occupied = true;
    targetSeat.disconnected = true;
    targetSeat.aiControlled = true;
    targetSeat.aiTakeover = true;
    targetSeat.isAI = true;
    targetSeat.lastNickname = targetNick;
    targetSeat.nickname = targetNick;
    targetSeat.originalPeerId = targetSeat.originalPeerId || targetSeat.peerId || `sim_peer_${targetIdx}`;
    targetSeat.peerId = null;
    targetSeat.disconnectedAt = Date.now();

    const hostSeatIdx = getHostSeatIdx();
    if (isHost) {
      broadcastToRoom({
        type: 'seat_ai_takeover',
        seatIdx: targetIdx,
        nickname: targetNick,
        isHostMigrated: false,
        newHostSeatIdx: hostSeatIdx,
        room: currentRoom
      });
    }
    applyInGameSeatTakeover(targetIdx, targetNick, false, hostSeatIdx);
    return {
      ok: true,
      seatIdx: targetIdx,
      nickname: targetNick,
      isHostMigrated: false,
      newHostSeatIdx: hostSeatIdx,
      offlineSeats: getOfflineSeats()
    };
  }

  function simulatePeerReconnectForTest(seatIdx) {
    if (!currentRoom || currentRoom.status !== 'playing') {
      return { ok: false, reason: 'not_in_multiplayer_match' };
    }
    const targetSeat = (typeof seatIdx === 'number' && currentRoom.seats[seatIdx])
      ? currentRoom.seats[seatIdx]
      : currentRoom.seats.find(s => s && s.disconnected);
    if (!targetSeat || !targetSeat.disconnected) {
      return { ok: false, reason: 'seat_not_disconnected' };
    }

    const restoredPeerId = targetSeat.originalPeerId || `sim_peer_${targetSeat.seatIdx}`;
    const restoredNick = targetSeat.lastNickname || targetSeat.nickname || `${targetSeat.seatIdx + 1}P`;
    targetSeat.occupied = true;
    targetSeat.disconnected = false;
    targetSeat.aiControlled = false;
    targetSeat.aiTakeover = false;
    targetSeat.isAI = false;
    targetSeat.peerId = restoredPeerId;
    targetSeat.originalPeerId = restoredPeerId;
    targetSeat.nickname = restoredNick;
    targetSeat.lastNickname = restoredNick;
    targetSeat.disconnectedAt = 0;

    let snapshot = null;
    const provider = snapshotProviders[currentRoom.mode];
    if (typeof provider === 'function') {
      try { snapshot = provider(); } catch (e) {}
    }

    if (isHost) {
      broadcastToRoom({
        type: 'seat_reconnected',
        seatIdx: targetSeat.seatIdx,
        nickname: restoredNick,
        peerId: restoredPeerId,
        room: currentRoom
      });
    }
    applyInGameSeatReconnected(targetSeat.seatIdx, restoredNick, restoredPeerId);
    if (restoredPeerId === myPeerId && snapshot) {
      applyIncomingStateSnapshot(snapshot, currentRoom.hostPeerId || 'system', targetSeat.seatIdx, MatchRNG.getState());
    }

    return {
      ok: true,
      seatIdx: targetSeat.seatIdx,
      nickname: restoredNick,
      peerId: restoredPeerId,
      snapshotCaptured: !!snapshot,
      snapshot,
      offlineSeats: getOfflineSeats()
    };
  }

  function resetSeatToEmptyAI(seat) {
    const roster = window.GLOBAL_CHIBI_ROSTER || [];
    const fallbackChar = roster[seat.seatIdx % Math.max(1, roster.length)]?.id || 'char2';
    seat.occupied = false;
    seat.isAI = true;
    seat.aiTakeover = false;
    seat.disconnected = false;
    seat.aiControlled = false;
    seat.peerId = null;
    seat.originalPeerId = null;
    seat.reconnectTokenHash = null;
    hostSeatRawTokens.delete(seat.seatIdx);
    seat.lastNickname = '';
    seat.disconnectedAt = 0;
    seat.nickname = 'AI 智能补位';
    seat.charId = fallbackChar;
    seat.ready = true;
    seat.isHost = false;
    seat.rttMs = 0;
  }

  function syncRoomStateToAll() {
    if (!isHost || !currentRoom) return;
    broadcastToRoom({ type: 'room_state', room: currentRoom });
    renderWaitingRoomModal();
  }

  function makeRoomSummaryCard() {
    if (!currentRoom) return null;
    const humanCount = currentRoom.seats.filter(s => s.occupied && !s.isAI).length;
    return {
      roomCode: currentRoom.roomCode,
      roomName: currentRoom.roomName,
      netType: currentRoom.netType,
      isPublic: currentRoom.isPublic,
      hostPeerId: currentRoom.hostPeerId,
      hostName: myNickname,
      mode: currentRoom.mode,
      modeLabel: getModeDisplayName(currentRoom.mode),
      ruleSummary: currentRoom.ruleSummary,
      humanCount,
      maxSeats: currentRoom.maxSeats,
      status: currentRoom.status,
      ts: Date.now()
    };
  }

  function broadcastRoomAnnouncement() {
    if (!isHost || !currentRoom || currentRoom.status !== 'waiting') return;
    const card = makeRoomSummaryCard();
    if (!card) return;
    const envRaw = JSON.stringify({
      from: myPeerId,
      to: '*',
      roomCode: currentRoom.roomCode,
      ts: Date.now(),
      _mid: `ann_${currentRoom.roomCode}_${Date.now()}`,
      payload: { type: 'lobby_room_up', room: card }
    });

    if (currentRoom.netType === 'lan') {
      if (bcChannel) { try { bcChannel.postMessage(envRaw); } catch (e) {} }
      if (lanWsConnected && lanWs && lanWs.readyState === WebSocket.OPEN) {
        try { lanWs.send(JSON.stringify({ sys: 'room_announce', room: card })); } catch (e) {}
      }
      if (mqttConnected && mqttClient) {
        mqttClient.publish(`${TOPIC_PREFIX}/lobby/lan`, envRaw);
      }
    } else if (currentRoom.isPublic) {
      if (mqttConnected && mqttClient) {
        mqttClient.publish(`${TOPIC_PREFIX}/lobby/online`, envRaw);
      }
      if (bcChannel) { try { bcChannel.postMessage(envRaw); } catch (e) {} }
    }
  }

  function broadcastRoomDown(roomCode, netType) {
    if (!roomCode) return;
    const envRaw = JSON.stringify({
      from: myPeerId,
      to: '*',
      roomCode,
      ts: Date.now(),
      _mid: `down_${roomCode}_${Date.now()}`,
      payload: { type: 'lobby_room_down', roomCode }
    });
    if (bcChannel) { try { bcChannel.postMessage(envRaw); } catch (e) {} }
    if (netType === 'lan' && lanWsConnected && lanWs && lanWs.readyState === WebSocket.OPEN) {
      try { lanWs.send(JSON.stringify({ sys: 'room_close', roomCode })); } catch (e) {}
    }
    if (mqttConnected && mqttClient) {
      mqttClient.publish(`${TOPIC_PREFIX}/lobby/${netType === 'lan' ? 'lan' : 'online'}`, envRaw);
    }
  }

  function upsertDiscoveredRoom(kind, card, viaTag = '') {
    if (!card || card.status !== 'waiting') return;
    const safeCode = sanitizeRoomCode(card.roomCode);
    if (!safeCode) return;
    const safeCard = Object.assign({}, card, {
      roomCode: safeCode,
      hostPeerId: sanitizePeerId(card.hostPeerId),
      humanCount: Math.max(1, Math.min(8, parseInt(card.humanCount, 10) || 1)),
      maxSeats: Math.max(2, Math.min(8, parseInt(card.maxSeats, 10) || 4)),
      _seenAt: Date.now()
    });
    if (viaTag) safeCard._via = viaTag;
    if (kind === 'lan') {
      discoveredLanRooms.set(safeCode, safeCard);
      renderLanLobbyList();
    } else {
      discoveredOnlineRooms.set(safeCode, safeCard);
      renderOnlineLobbyList();
    }
  }

  function startRoomHeartbeat() {
    stopRoomHeartbeat();
    if (isHost) {
      broadcastRoomAnnouncement();
      announceTimer = setInterval(() => {
        if (isHost && currentRoom && currentRoom.status === 'waiting') {
          broadcastRoomAnnouncement();
        }
      }, 3200);
    }
    heartbeatTimer = setInterval(() => {
      if (!currentRoom) return;
      const now = Date.now();
      if (isHost) {
        currentRoom.seats.forEach(s => {
          if (s.occupied && !s.isAI && !s.disconnected && !s.aiControlled && s.peerId && s.peerId !== myPeerId) {
            sendToPeer(s.peerId, { type: 'net_ping', sentTs: now });
            const last = peerLastSeen.get(s.peerId) || now;
            if (now - last > 18000) {
              handlePeerDisconnected(s.peerId);
            }
          }
        });
      } else if (currentRoom.hostPeerId) {
        sendToPeer(currentRoom.hostPeerId, { type: 'net_ping', sentTs: now });
        const lastHost = peerLastSeen.get(currentRoom.hostPeerId) || now;
        if (now - lastHost > 18000) {
          handlePeerDisconnected(currentRoom.hostPeerId);
        }
      }
    }, 3500);
  }

  function stopRoomHeartbeat() {
    if (announceTimer) { clearInterval(announceTimer); announceTimer = null; }
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  }

  // =========================================================================
  // 6. 创建房间 / 加入房间 / 开局控制 API
  // =========================================================================
  function getModeDisplayName(mode) {
    if (mode === 'gomoku') return '✨ 星轨五子棋 3D';
    if (mode === 'tycoon') return '⚙️ 机械大亨 3D';
    return '✈️ 日夜飞行棋 3D';
  }

  function collectWizardRules(mode) {
    if (mode === 'gomoku') {
      const style = document.querySelector('input[name="gomoku-rule-style"]:checked')?.value || 'astral';
      const hostSide = document.getElementById('sel-gomoku-side')?.value === '2' ? 2 : 1;
      const undoLim = parseInt(document.getElementById('sel-gomoku-undo-limit')?.value ?? '3', 10);
      const showNum = !!document.getElementById('chk-gomoku-numbers')?.checked;
      return {
        maxSeats: 2,
        ruleSummary: `${style === 'astral' ? '星轨共鸣' : '经典五子棋'} • 房主${hostSide === 1 ? '执黑先手' : '执白后手'} • 悔棋${undoLim}次`,
        rules: { ruleStyle: style, hostColor: hostSide, maxUndos: Number.isNaN(undoLim) ? 3 : undoLim, showNumbers: showNum }
      };
    }
    if (mode === 'tycoon') {
      const mapSize = parseInt(document.querySelector('input[name="tycoon-map-size"]:checked')?.value || '64', 10) || 64;
      const pCount = parseInt(document.getElementById('sel-tycoon-player-count')?.value || '5', 10) || 5;
      const startCash = parseInt(document.getElementById('sel-tycoon-start-cash')?.value || '15000', 10) || 15000;
      const winModeVal = document.querySelector('input[name="tycoon-win-mode"]:checked')?.value || 'bankrupt';
      const tycoonWinMode = winModeVal === 'fixed_rounds' ? 'fixed_rounds' : 'bankrupt';
      const rawMaxRounds = parseInt(document.getElementById('sel-tycoon-max-rounds')?.value || '30', 10);
      const tycoonMaxRounds = [20, 30, 50, 80].includes(rawMaxRounds) ? rawMaxRounds : 30;
      const winDesc = tycoonWinMode === 'fixed_rounds' ? `固定${tycoonMaxRounds}轮资产排名` : '经典破产淘汰';
      return {
        maxSeats: Math.max(2, Math.min(6, pCount)),
        ruleSummary: `${mapSize}格赛博都市 • ${pCount}人局 • ${winDesc} • 初始启动金 ⚙️${startCash.toLocaleString()}`,
        rules: { mapSize, playerCount: pCount, startCash, tycoonWinMode, tycoonMaxRounds }
      };
    }
    // aero
    const roundCyc = parseInt(document.getElementById('sel-round-cycle')?.value || '4', 10) || 4;
    const dayTrig = parseInt(document.getElementById('sel-day-trigger')?.value || '1', 10) || 1;
    const nightTrig = parseInt(document.getElementById('sel-night-trigger')?.value || '1', 10) || 1;
    const dayR = !!document.getElementById('chk-day-reward')?.checked;
    const dayP = !!document.getElementById('chk-day-penalty')?.checked;
    const nightR = !!document.getElementById('chk-night-reward')?.checked;
    const nightP = !!document.getElementById('chk-night-penalty')?.checked;
    const tk = window.getTakeoffOptionValue ? window.getTakeoffOptionValue() : '5,6';
    return {
      maxSeats: 4,
      ruleSummary: `起飞[${tk === 'all' ? '任意点' : tk + '点'}] • 每${roundCyc}轮昼夜交替`,
      rules: { takeoffOption: tk, roundCycleLimit: roundCyc, dayTrig, nightTrig, dayR, dayP, nightR, nightP }
    };
  }

  function createRoomFromWizard(netType, mode) {
    initBroadcastChannel();
    if (netType === 'lan') {
      if (!lanWsConnected) {
        const defaultEp = resolveDefaultLanEndpoint();
        connectLanServer(defaultEp, true);
      }
      ensureMqttConnected();
    } else {
      ensureMqttConnected();
    }

    const nickInp = document.getElementById('inp-wizard-nickname');
    if (nickInp && nickInp.value.trim()) {
      setNickname(nickInp.value.trim());
    }
    const nameInp = document.getElementById('inp-wizard-room-name');
    const isPub = netType === 'online' ? (document.getElementById('chk-wizard-room-public')?.checked !== false) : true;
    const hero = window.CharacterAppearance ? window.CharacterAppearance.getSelected() : { id: 'char1', name: 'Echo' };
    const cfg = collectWizardRules(mode);
    const roomCode = String(Math.floor(100000 + Math.random() * 900000));
    const hostReconnectToken = generateReconnectToken();
    const roomName = (nameInp && nameInp.value.trim())
      ? nameInp.value.trim().slice(0, 24)
      : `${myNickname}的${mode === 'tycoon' ? '机械大亨' : (mode === 'gomoku' ? '星轨五子棋' : '飞行棋')}房`;

    const roster = window.GLOBAL_CHIBI_ROSTER || [];
    const otherChars = roster.filter(c => c.id !== hero.id);
    const seats = [];
    for (let i = 0; i < cfg.maxSeats; i++) {
      if (i === 0) {
        seats.push({
          seatIdx: 0,
          occupied: true,
          isAI: false,
          aiTakeover: false,
          disconnected: false,
          aiControlled: false,
          peerId: myPeerId,
          originalPeerId: myPeerId,
          reconnectTokenHash: hashReconnectToken(hostReconnectToken),
          nickname: myNickname,
          lastNickname: myNickname,
          disconnectedAt: 0,
          charId: hero.id,
          ready: true,
          isHost: true,
          rttMs: 0
        });
      } else {
        const aiCh = otherChars[(i - 1) % Math.max(1, otherChars.length)] || hero;
        seats.push({
          seatIdx: i,
          occupied: false,
          isAI: true,
          aiTakeover: false,
          disconnected: false,
          aiControlled: false,
          peerId: null,
          originalPeerId: null,
          reconnectTokenHash: null,
          nickname: mode === 'gomoku' ? '等待玩家加入...' : 'AI 智能补位 (可加入)',
          lastNickname: '',
          disconnectedAt: 0,
          charId: aiCh.id,
          ready: true,
          isHost: false,
          rttMs: 0
        });
      }
    }

    leaveCurrentRoom(true);
    isHost = true;
    hostSeatRawTokens.clear();
    hostSeatRawTokens.set(0, hostReconnectToken);
    saveStoredReconnectToken(roomCode, hostReconnectToken);
    currentRoom = {
      roomCode,
      roomName,
      netType,
      isPublic: isPub,
      hostPeerId: myPeerId,
      mode,
      maxSeats: cfg.maxSeats,
      ruleSummary: cfg.ruleSummary,
      rules: cfg.rules,
      status: 'waiting',
      seats
    };

    if (mqttClient) {
      mqttClient.subscribe(`${TOPIC_PREFIX}/room/${roomCode}`);
    }
    openWaitingRoomModal();
    clearRoomChatBox();
    appendRoomChatLine('系统', netType === 'lan'
      ? `📶 局域网房间已建立！房间号【${roomCode}】。同一电脑多开窗口或同一 WiFi 好友打开「局域网联机」即可一键加入！`
      : `🌐 多人联机房间已建立！6 位房间邀请码：【${roomCode}】，快发给好友或在大厅等待加入吧！`
    );
    startRoomHeartbeat();
  }

  function joinRoomByCode(rawCode, netTypeHint = 'online', hostPeerIdHint = null) {
    const code = sanitizeRoomCode(rawCode);
    if (!code) {
      showNetToast('⚠️ 请输入有效的 6 位房间号！');
      return;
    }
    const safeHostPeerId = sanitizePeerId(hostPeerIdHint) || null;
    const safeNetType = netTypeHint === 'lan' ? 'lan' : 'online';
    initBroadcastChannel();
    if (safeNetType === 'lan') {
      if (!lanWsConnected) {
        const epInp = document.getElementById('inp-lan-ip-endpoint');
        const ep = (epInp && epInp.value.trim()) ? epInp.value.trim() : resolveDefaultLanEndpoint();
        connectLanServer(ep, true);
      }
      ensureMqttConnected();
    } else {
      ensureMqttConnected();
    }

    const nickEl = document.getElementById(safeNetType === 'lan' ? 'inp-lan-nickname' : 'inp-online-nickname');
    if (nickEl && nickEl.value.trim()) {
      setNickname(nickEl.value.trim());
    }
    const myChar = window.CharacterAppearance ? window.CharacterAppearance.getSelected().id : 'char1';

    clearPendingJoinRequest();
    pendingJoinCode = code;
    pendingJoinRequest = {
      code,
      netTypeHint: safeNetType,
      hostPeerIdHint: safeHostPeerId,
      charId: myChar,
      retryTimer: null
    };
    showNetToast(`🔌 正在连接房间 #${code} ...`);

    sendPendingJoinRequest();
    // 1.1秒后若尚未进房补发一次握手，同时在 MQTT onStatusChange(true) / lanWs.onopen 就绪时也会立刻补发
    pendingJoinRequest.retryTimer = setTimeout(() => {
      if (pendingJoinRequest && pendingJoinRequest.code === code && !currentRoom) {
        sendPendingJoinRequest();
      }
    }, 1100);

    armPendingJoinTimeout(code, 7500);
  }

  function leaveCurrentRoom(silent = false) {
    stopRoomHeartbeat();
    clearPendingJoinRequest();
    if (currentRoom) {
      const oldCode = currentRoom.roomCode;
      const oldNet = currentRoom.netType;
      const inGame = (currentRoom.status === 'playing');
      if (isHost) {
        if (inGame) {
          // 对局中房主离席：不解散房间，通知在线真人触发顺位接管并保留重连席位
          const mySeat = getMySeat();
          broadcastToRoom({ type: 'peer_leave_room', isHostLeaving: true, seatIdx: mySeat ? mySeat.seatIdx : 0 });
        } else {
          broadcastToRoom({ type: 'room_closed', roomCode: oldCode });
          broadcastRoomDown(oldCode, oldNet);
        }
      } else if (currentRoom.hostPeerId) {
        sendToPeer(currentRoom.hostPeerId, { type: 'peer_leave_room' });
      }
    }
    closeAllRtcPeers();
    hostSeatRawTokens.clear();
    currentRoom = null;
    isHost = false;
    currentMatchSeed = 0;
    lastCustomMapProject = null;
    if (!isUserInLanContext()) {
      cancelLanReconnectTimer();
    }
    MatchRNG.disable();
    resetPauseStateSilent();
    closeModalSafe('modal-multiplayer-room');
    updateInGameNetBadge();
    if (!silent) showNetToast('已退出联机房间。');
  }

  function setNickname(newNick) {
    const clean = String(newNick || '').trim().slice(0, 12);
    if (!clean) return;
    myNickname = clean;
    try { localStorage.setItem('zll_player_nickname_v1', myNickname); } catch (e) {}
    ['inp-wizard-nickname', 'inp-online-nickname', 'inp-lan-nickname', 'inp-room-my-nick'].forEach(id => {
      const el = document.getElementById(id);
      if (el && el.value !== myNickname) el.value = myNickname;
    });
    if (currentRoom) {
      const mySeat = getMySeat();
      if (mySeat) {
        mySeat.nickname = myNickname;
        mySeat.lastNickname = myNickname;
        if (isHost) {
          syncRoomStateToAll();
          broadcastRoomAnnouncement();
        } else {
          sendToPeer(currentRoom.hostPeerId, { type: 'guest_update', nickname: myNickname });
        }
      }
    }
  }

  function notifyMyCharacterChanged(charId) {
    if (!currentRoom) return;
    const mySeat = getMySeat();
    if (!mySeat) return;
    mySeat.charId = charId;
    if (isHost) {
      syncRoomStateToAll();
    } else {
      sendToPeer(currentRoom.hostPeerId, { type: 'guest_update', charId });
      renderWaitingRoomModal();
    }
  }

  function toggleGuestReady() {
    if (!currentRoom || isHost) return;
    const mySeat = getMySeat();
    if (!mySeat) return;
    mySeat.ready = !mySeat.ready;
    sendToPeer(currentRoom.hostPeerId, { type: 'guest_update', ready: mySeat.ready });
    renderWaitingRoomModal();
  }

  function hostKickSeat(seatIdx) {
    if (!isHost || !currentRoom || seatIdx <= 0) return;
    const seat = currentRoom.seats[seatIdx];
    if (!seat || !seat.occupied) return;
    const kickedPeer = seat.peerId;
    const oldNick = seat.nickname;
    resetSeatToEmptyAI(seat);
    syncRoomStateToAll();
    if (kickedPeer) {
      sendToPeer(kickedPeer, { type: 'room_state', room: currentRoom });
      setTimeout(() => closeRtcPeer(kickedPeer), 400);
    }
    appendRoomChatLine('系统', `房主移出了 ${seatIdx + 1}P【${oldNick}】。`);
    broadcastRoomAnnouncement();
  }

  function sendRoomChat() {
    const inp = document.getElementById('inp-mp-room-chat');
    if (!inp || !currentRoom) return;
    const txt = inp.value.trim().slice(0, 80);
    if (!txt) return;
    inp.value = '';
    const pkt = { type: 'room_chat', sender: myNickname, text: txt };
    appendRoomChatLine(myNickname, txt);
    sendToHostOrBroadcast(pkt);
  }

  async function hostStartMatch() {
    if (!isHost || !currentRoom) return;
    const humanSeats = currentRoom.seats.filter(s => s.occupied && !s.isAI);
    if (currentRoom.mode === 'gomoku' && humanSeats.length < 2) {
      showNetToast('⚠️ 星轨五子棋联机需 2 位玩家到齐后再开始对局！');
      return;
    }
    const unready = humanSeats.find(s => !s.isHost && !s.ready);
    if (unready) {
      showNetToast(`⚠️ 请等待【${unready.nickname}】准备就绪后再开局！`);
      return;
    }

    // 防止空位 AI 与真人角色完全重复，为未占用的 AI 席位整理不撞车角色
    const roster = window.GLOBAL_CHIBI_ROSTER || [];
    const usedByHumans = new Set(humanSeats.map(s => s.charId));
    const remainingChars = roster.filter(c => !usedByHumans.has(c.id));
    let remCursor = 0;
    currentRoom.seats.forEach(s => {
      if (!s.occupied) {
        s.isAI = true;
        s.disconnected = false;
        s.aiControlled = false;
        s.nickname = 'AI';
        s.lastNickname = '';
        s.originalPeerId = null;
        if (remainingChars.length > 0) {
          s.charId = remainingChars[remCursor % remainingChars.length].id;
          remCursor++;
        }
      } else {
        s.disconnected = false;
        s.aiControlled = false;
        s.aiTakeover = false;
        s.originalPeerId = s.peerId || s.originalPeerId;
        s.lastNickname = s.nickname || s.lastNickname;
        s.disconnectedAt = 0;
      }
    });

    currentRoom.status = 'playing';
    broadcastRoomDown(currentRoom.roomCode, currentRoom.netType);
    resetPauseStateSilent();

    const matchSeed = ((Date.now() & 0x7FFFFFFF) ^ Math.floor(Math.random() * 0x7FFFFFFF)) >>> 0;
    currentMatchSeed = matchSeed;
    let customMapProject = null;
    if (currentRoom.mode === 'tycoon' && window.TycoonApp && typeof TycoonApp.exportCleanProjectForSync === 'function') {
      try {
        customMapProject = await TycoonApp.exportCleanProjectForSync(currentRoom.rules.mapSize);
      } catch (e) {}
    }
    lastCustomMapProject = customMapProject;

    broadcastToRoom({
      type: 'match_start',
      room: currentRoom,
      matchSeed,
      customMapProject
    });

    launchMultiplayerMatchClient(matchSeed, customMapProject);
  }

  function launchMultiplayerMatchClient(matchSeed, customMapProject) {
    closeModalSafe('modal-multiplayer-room');
    MatchRNG.setSeed(matchSeed);
    updateInGameNetBadge();
    renderOfflineBanner();
    renderPauseOverlay();

    if (!currentRoom) return;
    const mode = currentRoom.mode;
    if (mode === 'gomoku' && window.GomokuApp && typeof GomokuApp.launchMultiplayer === 'function') {
      GomokuApp.launchMultiplayer(currentRoom);
    } else if (mode === 'tycoon' && window.TycoonApp && typeof TycoonApp.launchMultiplayer === 'function') {
      TycoonApp.launchMultiplayer(currentRoom, customMapProject);
    } else if (typeof window.launchAeroMultiplayer === 'function') {
      window.launchAeroMultiplayer(currentRoom);
    }
  }

  function sendGameCmd(mode, action, data = {}) {
    if (!currentRoom || currentRoom.status !== 'playing') return;
    const pkt = {
      type: 'game_cmd',
      mode,
      action,
      data,
      rngState: MatchRNG.getState()
    };
    sendToHostOrBroadcast(pkt);
  }

  function getMySeat() {
    if (!currentRoom) return null;
    return currentRoom.seats.find(s => s.occupied && !s.disconnected && s.peerId === myPeerId) || null;
  }

  function isActiveMultiplayer(mode = null) {
    if (!currentRoom || currentRoom.status !== 'playing') return false;
    if (mode && currentRoom.mode !== mode) return false;
    return true;
  }

  // =========================================================================
  // 7. 界面渲染辅助（在线大厅、局域网大厅、房间准备室、局内网络状态徽章、轻提示）
  // =========================================================================
  function closeModalSafe(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  }

  function showNetToast(msg) {
    let box = document.getElementById('zll-net-toast');
    if (!box) {
      box = document.createElement('div');
      box.id = 'zll-net-toast';
      box.style.cssText = 'position:fixed; top:18px; left:50%; transform:translateX(-50%); z-index:99999; background:rgba(15,23,42,0.94); color:#FDE047; border:1.5px solid #F59E0B; padding:9px 18px; border-radius:999px; font-size:12px; font-weight:900; box-shadow:0 10px 28px rgba(0,0,0,0.45); pointer-events:none; transition:opacity 0.25s ease;';
      document.body.appendChild(box);
    }
    box.innerText = msg;
    box.style.opacity = '1';
    clearTimeout(box._tid);
    box._tid = setTimeout(() => { box.style.opacity = '0'; }, 3400);
  }

  function updateLobbyConnectionLabels() {
    const onLbl = document.getElementById('online-lobby-net-status');
    if (onLbl) {
      if (mqttConnected) {
        onLbl.innerHTML = `<span style="color:#10B981; font-weight:900;">🟢 P2P 信令大厅已连接</span> <span style="opacity:0.75;">(WebRTC 原生直连 • 免服零抽成)</span>`;
      } else {
        onLbl.innerHTML = `<span style="color:#D97706; font-weight:800;">🟡 正在连接公共 P2P 信令节点...</span>`;
      }
    }
    const lanLbl = document.getElementById('lan-lobby-net-status');
    if (lanLbl) {
      const parts = ['🟢 同机多窗直连就绪'];
      if (lanWsConnected) parts.push(`🟢 局域网主机 (${lanHostEndpoint}) 已连接`);
      else if (mqttConnected) parts.push('🟢 同 WiFi 路由发现就绪');
      else parts.push('⚪ 纯离线跨机可运行「启动局域网主机.bat」');
      lanLbl.innerText = parts.join(' ｜ ');
    }
  }

  function refreshOnlineLobby() {
    initBroadcastChannel();
    ensureMqttConnected();
    updateLobbyConnectionLabels();
    const now = Date.now();
    for (const [k, v] of discoveredOnlineRooms.entries()) {
      if (now - (v._seenAt || 0) > 15000) discoveredOnlineRooms.delete(k);
    }
    const discRaw = JSON.stringify({
      from: myPeerId, to: '*', ts: now, _mid: `disc_on_${myPeerId}_${now}`,
      payload: { type: 'lobby_discover_req' }
    });
    if (mqttConnected && mqttClient) mqttClient.publish(`${TOPIC_PREFIX}/lobby/online`, discRaw);
    if (bcChannel) { try { bcChannel.postMessage(discRaw); } catch (e) {} }
    renderOnlineLobbyList();
  }

  function refreshLanLobby(connectCustomIp = false) {
    initBroadcastChannel();
    const ipInp = document.getElementById('inp-lan-ip-endpoint');
    if (connectCustomIp && ipInp && ipInp.value.trim()) {
      connectLanServer(ipInp.value.trim(), false);
    } else if (!lanWsConnected) {
      const defaultEp = resolveDefaultLanEndpoint();
      if (ipInp && (!ipInp.value.trim() || ipInp.value.trim() === '127.0.0.1:7777')) {
        ipInp.value = defaultEp;
      }
      connectLanServer(defaultEp, true);
    } else if (lanWs && lanWs.readyState === WebSocket.OPEN) {
      lanWs.send(JSON.stringify({ sys: 'list_rooms' }));
    }
    ensureMqttConnected();
    updateLobbyConnectionLabels();

    const now = Date.now();
    for (const [k, v] of discoveredLanRooms.entries()) {
      if (now - (v._seenAt || 0) > 15000) discoveredLanRooms.delete(k);
    }
    const discRaw = JSON.stringify({
      from: myPeerId, to: '*', ts: now, _mid: `disc_lan_${myPeerId}_${now}`,
      payload: { type: 'lobby_discover_req' }
    });
    if (bcChannel) { try { bcChannel.postMessage(discRaw); } catch (e) {} }
    if (mqttConnected && mqttClient) mqttClient.publish(`${TOPIC_PREFIX}/lobby/lan`, discRaw);
    renderLanLobbyList();
  }

  function ensureLobbyJoinDelegation(container, netType) {
    if (!container || container.dataset.zllJoinDelegated === '1') return;
    container.dataset.zllJoinDelegated = '1';
    container.addEventListener('click', (ev) => {
      const btn = ev.target && ev.target.closest ? ev.target.closest('button[data-join-room-code]') : null;
      if (!btn || !container.contains(btn)) return;
      const code = sanitizeRoomCode(btn.getAttribute('data-join-room-code'));
      const hostId = sanitizePeerId(btn.getAttribute('data-join-host-peer'));
      if (!code) {
        showNetToast('⚠️ 房间号格式无效，已拦截异常入房请求。');
        return;
      }
      joinRoomByCode(code, netType, hostId || null);
    });
  }

  function renderOnlineLobbyList() {
    const tbody = document.getElementById('online-lobby-tbody');
    if (!tbody) return;
    ensureLobbyJoinDelegation(tbody, 'online');
    const now = Date.now();
    const list = Array.from(discoveredOnlineRooms.values()).filter(r =>
      r && now - (r._seenAt || 0) <= 16000 && sanitizeRoomCode(r.roomCode)
    );
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="padding:28px 12px; text-align:center; color:#78716C; font-weight:700;">
        🌐 当前暂无公开等待中的房间<br>
        <span style="font-size:11px; font-weight:600;">可在上方直接输入好友发来的 <b>6 位房间码</b> 加入，或点击右下角「➕ 创建联机房间」开房！</span>
      </td></tr>`;
      return;
    }
    tbody.innerHTML = list.map(r => {
      const safeCode = sanitizeRoomCode(r.roomCode);
      const safeHostId = sanitizePeerId(r.hostPeerId);
      const safeHumans = Math.max(1, Math.min(8, parseInt(r.humanCount, 10) || 1));
      const safeMaxSeats = Math.max(2, Math.min(8, parseInt(r.maxSeats, 10) || 4));
      return `
      <tr style="border-bottom: 1px solid rgba(148,163,184,0.2);">
        <td style="padding: 10px 8px;">
          <div class="night-text-main" style="font-weight: 900; font-size: 13px;">${escapeHtml(r.roomName)} <span style="font-family:monospace; font-size:11px; color:#D97706;">#${escapeHtml(safeCode)}</span></div>
          <div class="night-subtext" style="font-size: 10px; color: #78716C;">房主: ${escapeHtml(r.hostName || '玩家')} • ${escapeHtml(r.ruleSummary || '')}</div>
        </td>
        <td style="padding: 10px 8px; color: #D97706; font-weight: 800;">${escapeHtml(r.modeLabel || '')}</td>
        <td style="padding: 10px 8px; font-weight: 800;">${safeHumans} / ${safeMaxSeats}</td>
        <td style="padding: 10px 8px; color: #10B981; font-family: monospace; font-weight: 800;">P2P直连</td>
        <td style="padding: 10px 8px; text-align: right;">
          <button type="button" data-join-room-code="${escapeHtml(safeCode)}" data-join-host-peer="${escapeHtml(safeHostId)}" class="primary-gold-btn" style="padding: 5px 14px; font-size: 11px;">加入房间</button>
        </td>
      </tr>
    `;
    }).join('');
  }

  function renderLanLobbyList() {
    const box = document.getElementById('lan-lobby-room-list');
    if (!box) return;
    ensureLobbyJoinDelegation(box, 'lan');
    const now = Date.now();
    const list = Array.from(discoveredLanRooms.values()).filter(r =>
      r && now - (r._seenAt || 0) <= 16000 && sanitizeRoomCode(r.roomCode)
    );
    if (list.length === 0) {
      box.innerHTML = `<div class="night-card-bg" style="padding:22px 16px; border-radius:14px; border:1px dashed rgba(217,119,6,0.4); text-align:center; color:#78716C; font-size:12px; line-height:1.6;">
        📶 <b>正在监听同一 WiFi / 本机局域网广播...</b><br>
        • 同电脑测试：另开一个游戏窗口点击「开始游戏 ➔ 创建局域网房间」，此处会自动秒出房间！<br>
        • 跨电脑离线 WiFi：房主双击运行根目录 <code>启动局域网主机.bat</code>，客机在上方填入房主局域网 <code>IP:7777</code> 即可 2ms 极速直连！
      </div>`;
      return;
    }
    box.innerHTML = list.map(r => {
      const safeCode = sanitizeRoomCode(r.roomCode);
      const safeHostId = sanitizePeerId(r.hostPeerId);
      const safeHumans = Math.max(1, Math.min(8, parseInt(r.humanCount, 10) || 1));
      const safeMaxSeats = Math.max(2, Math.min(8, parseInt(r.maxSeats, 10) || 4));
      return `
      <div class="menu-card-btn" style="padding: 12px 14px; margin-bottom: 8px;">
        <div style="display: flex; align-items: center; gap: 12px;">
          <span style="font-size: 24px;">${r.mode === 'tycoon' ? '⚙️' : (r.mode === 'gomoku' ? '✨' : '✈️')}</span>
          <div>
            <div class="night-text-main" style="font-size: 14px; font-weight: 900; color: #292524;">
              ${escapeHtml(r.roomName)} <span style="font-family:monospace; color:#EA580C;">#${escapeHtml(safeCode)}</span>
            </div>
            <div class="night-subtext" style="font-size: 11px; color: #78716C;">
              ${escapeHtml(r.modeLabel || '')} • 人数 ${safeHumans}/${safeMaxSeats} • ${escapeHtml(r.ruleSummary || '')}
            </div>
          </div>
        </div>
        <button type="button" data-join-room-code="${escapeHtml(safeCode)}" data-join-host-peer="${escapeHtml(safeHostId)}" class="primary-gold-btn" style="padding: 6px 14px; font-size: 12px; white-space:nowrap;">直连加入</button>
      </div>
    `;
    }).join('');
  }

  function openWaitingRoomModal() {
    renderWaitingRoomModal();
    const el = document.getElementById('modal-multiplayer-room');
    if (el) el.classList.remove('hidden');
  }

  function renderWaitingRoomModal() {
    if (!currentRoom) return;
    const titleEl = document.getElementById('mp-room-title');
    const badgeEl = document.getElementById('mp-room-net-badge');
    const codeEl = document.getElementById('mp-room-code');
    const metaEl = document.getElementById('mp-room-rule-summary');
    const lanHintEl = document.getElementById('mp-room-lan-ip-bar');
    const seatsEl = document.getElementById('mp-room-seats-grid');
    const btnStart = document.getElementById('btn-mp-room-start');
    const btnReady = document.getElementById('btn-mp-room-ready');

    if (titleEl) titleEl.innerText = currentRoom.roomName;
    if (badgeEl) {
      badgeEl.innerText = currentRoom.netType === 'lan' ? '📶 局域网直连房间' : '🌐 互联网 P2P 房间';
      badgeEl.style.background = currentRoom.netType === 'lan' ? 'rgba(234,88,12,0.16)' : 'rgba(14,165,233,0.16)';
      badgeEl.style.color = currentRoom.netType === 'lan' ? '#EA580C' : '#0284C7';
    }
    if (codeEl) codeEl.innerText = currentRoom.roomCode;
    if (metaEl) metaEl.innerText = `${getModeDisplayName(currentRoom.mode)} ｜ ${currentRoom.ruleSummary || ''}`;

    if (lanHintEl) {
      if (currentRoom.netType === 'lan') {
        lanHintEl.classList.remove('hidden');
        const ipStr = lanServerIps.length > 0
          ? `局域网主机已就绪：同一 WiFi 朋友可输入 ${lanServerIps[0]}:7777（或浏览器直接打开 http://${lanServerIps[0]}:7777）加入！`
          : `同网自动发现已开启！若处于无外网纯内网路由器，可双击根目录「启动局域网主机.bat」提供离线直连。`;
        lanHintEl.innerText = `💡 ${ipStr}`;
      } else {
        lanHintEl.classList.add('hidden');
      }
    }

    if (seatsEl) {
      if (seatsEl.dataset.zllSeatDelegated !== '1') {
        seatsEl.dataset.zllSeatDelegated = '1';
        seatsEl.addEventListener('click', (ev) => {
          const kickBtn = ev.target && ev.target.closest ? ev.target.closest('button[data-kick-seat]') : null;
          if (kickBtn && seatsEl.contains(kickBtn)) {
            const idx = parseInt(kickBtn.getAttribute('data-kick-seat'), 10);
            if (!Number.isNaN(idx) && idx > 0) hostKickSeat(idx);
            return;
          }
          const charBtn = ev.target && ev.target.closest ? ev.target.closest('button[data-open-char-modal]') : null;
          if (charBtn && seatsEl.contains(charBtn) && window.CharacterAppearance && typeof window.CharacterAppearance.openModal === 'function') {
            window.CharacterAppearance.openModal();
          }
        });
      }
      const roster = window.GLOBAL_CHIBI_ROSTER || [];
      seatsEl.innerHTML = currentRoom.seats.map(s => {
        const ch = roster.find(c => c.id === s.charId) || roster[0] || { name: '角色', title: '', avatar: 'assets/characters/char1_avatar.png', color: '#9333EA' };
        const isMe = (s.occupied && s.peerId === myPeerId);
        const safeSeatIdx = Math.max(0, parseInt(s.seatIdx, 10) || 0);
        const rtc = s.peerId ? rtcPeers.get(s.peerId) : null;
        const p2pTag = (rtc && rtc.connected) ? '⚡P2P' : '';
        let statusPill = '';
        if (s.isHost) {
          statusPill = `<span style="font-size:10px; padding:2px 8px; border-radius:999px; background:#F59E0B; color:#451A03; font-weight:900;">👑 房主</span>`;
        } else if (s.occupied) {
          statusPill = s.ready
            ? `<span style="font-size:10px; padding:2px 8px; border-radius:999px; background:#10B981; color:#FFFFFF; font-weight:900;">✓ 已准备 ${p2pTag}</span>`
            : `<span style="font-size:10px; padding:2px 8px; border-radius:999px; background:#E2E8F0; color:#475569; font-weight:900;">⏳ 准备中</span>`;
        } else {
          statusPill = `<span style="font-size:10px; padding:2px 8px; border-radius:999px; background:rgba(148,163,184,0.2); color:#64748B; font-weight:800;">${currentRoom.mode === 'gomoku' ? '空位待加入' : '🤖 AI 补位'}</span>`;
        }

        const actionBtns = [];
        if (isMe) {
          actionBtns.push(`<button type="button" data-open-char-modal="1" class="primary-gold-btn" style="padding:4px 10px; font-size:11px; background:linear-gradient(135deg,#9333EA,#7E22CE); border-color:#D8B4FE; color:#FFF;">👤 更换人物</button>`);
        } else if (isHost && s.occupied && !s.isHost) {
          actionBtns.push(`<button type="button" data-kick-seat="${safeSeatIdx}" class="glass-btn" style="padding:3px 8px; font-size:10px; color:#DC2626;">移出</button>`);
        }

        return `<div class="night-card-bg" style="padding:10px 12px; border-radius:12px; background:${isMe ? 'linear-gradient(135deg,rgba(250,245,255,0.95),rgba(254,243,199,0.85))' : '#F8F5EE'}; border:1.5px solid ${isMe ? '#9333EA' : (s.occupied ? '#F59E0B' : 'rgba(148,163,184,0.35)')}; display:flex; align-items:center; justify-content:space-between; gap:10px;">
          <div style="display:flex; align-items:center; gap:10px; min-width:0;">
            <img src="${escapeHtml(ch.avatar)}" alt="${escapeHtml(ch.name)}" style="width:42px; height:42px; border-radius:10px; object-fit:contain; background:#FFF; border:1.5px solid ${escapeHtml(ch.color || '#9333EA')}; flex-shrink:0; opacity:${s.occupied ? '1' : '0.65'};">
            <div style="min-width:0;">
              <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                <span style="font-size:11px; font-weight:900; color:#B45309;">${safeSeatIdx + 1}P</span>
                <span class="night-text-main" style="font-size:13px; font-weight:900; color:#1C1917;">${escapeHtml(s.nickname)}${isMe ? ' (你)' : ''}</span>
                ${statusPill}
              </div>
              <div class="night-subtext" style="font-size:11px; color:#6B21A8; font-weight:700; margin-top:2px;">
                出战人物：${escapeHtml(ch.name)}${ch.title ? '（' + escapeHtml(ch.title) + '）' : ''}
              </div>
            </div>
          </div>
          <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">${actionBtns.join('')}</div>
        </div>`;
      }).join('');
    }

    if (btnStart && btnReady) {
      if (isHost) {
        btnStart.classList.remove('hidden');
        btnReady.classList.add('hidden');
        const humanCnt = currentRoom.seats.filter(s => s.occupied && !s.isAI).length;
        btnStart.innerText = currentRoom.mode === 'gomoku'
          ? (humanCnt >= 2 ? '🚀 双人到齐 • 立即开战！' : '⏳ 等待 2P 玩家加入...')
          : `🚀 开始联机对局 (${humanCnt}真人 + ${currentRoom.maxSeats - humanCnt}AI)`;
      } else {
        btnStart.classList.add('hidden');
        btnReady.classList.remove('hidden');
        const mySeat = getMySeat();
        btnReady.innerText = (mySeat && mySeat.ready) ? '✅ 已准备 (点击取消)' : '✋ 点击准备就绪';
      }
    }
  }

  function clearRoomChatBox() {
    const box = document.getElementById('mp-room-chat-log');
    if (box) box.innerHTML = '';
  }

  function appendRoomChatLine(sender, text) {
    const box = document.getElementById('mp-room-chat-log');
    if (!box) return;
    const row = document.createElement('div');
    row.style.cssText = 'font-size:11px; line-height:1.5; margin-bottom:3px;';
    const isSys = sender === '系统';
    row.innerHTML = isSys
      ? `<span style="color:#D97706; font-weight:800;">[系统] ${escapeHtml(text)}</span>`
      : `<b style="color:#7E22CE;">${escapeHtml(sender)}:</b> <span class="night-text-main">${escapeHtml(text)}</span>`;
    box.appendChild(row);
    box.scrollTop = box.scrollHeight;
  }

  function copyRoomCode() {
    if (!currentRoom) return;
    const text = currentRoom.roomCode;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        showNetToast(`📋 已复制房间邀请码：${text}`);
      }).catch(() => {
        showNetToast(`房间邀请码：${text}`);
      });
    } else {
      showNetToast(`房间邀请码：${text}`);
    }
  }

  function applyInGameNetPillDockPosition(pill) {
    if (!pill || !currentRoom) return;
    // 层级严格固定在 z-index: 60（低于通用模态框 z-index: 100），且按三款游戏真实 HUD 空白区自动避让
    pill.style.zIndex = '60';
    pill.style.left = '50%';
    pill.style.right = 'auto';
    pill.style.transform = 'translateX(-50%)';
    if (currentRoom.mode === 'tycoon') {
      // 机械大亨：底部居中被扇形道具手牌槽(.cyber-hand-stage)占用，停靠在顶部次级留白（FPS 胶囊 + 赛博日历下方）
      const calDock = document.querySelector('.cyber-calendar-dock');
      const calVisible = !!(calDock && calDock.style.display !== 'none' && !calDock.classList.contains('hidden'));
      pill.style.top = calVisible ? '92px' : '54px';
      pill.style.bottom = 'auto';
    } else if (currentRoom.mode === 'gomoku') {
      // 星轨五子棋：左下角为坐标条(.gm2-corner-coord)，底部居中为对局战报 Toast，停靠在顶部中央双阵营卡之间的留白区（FPS 下方）
      pill.style.top = '54px';
      pill.style.bottom = 'auto';
    } else {
      // 日夜飞行棋：左下角为主角卡(.aero-hero-zone)，右下角为掷骰台(.aero-action-hub)，底部居中彻底留空
      pill.style.top = 'auto';
      pill.style.bottom = '12px';
    }
  }

  function updateInGameNetBadge() {
    let pill = document.getElementById('zll-ingame-net-pill');
    if (!currentRoom || currentRoom.status !== 'playing') {
      if (pill) pill.classList.add('hidden');
      return;
    }
    if (!pill) {
      pill = document.createElement('div');
      pill.id = 'zll-ingame-net-pill';
      pill.style.cssText = 'position:fixed; bottom:12px; left:50%; transform:translateX(-50%); z-index:60; background:rgba(15,23,42,0.86); color:#E2E8F0; border:1px solid rgba(245,158,11,0.45); border-radius:999px; padding:3px 7px 3px 11px; font-size:11px; font-weight:800; display:flex; align-items:center; gap:7px; white-space:nowrap; max-width:calc(100vw - 32px); pointer-events:auto; backdrop-filter:blur(12px); box-shadow:0 8px 24px rgba(0,0,0,0.42);';
      document.body.appendChild(pill);
    }
    applyInGameNetPillDockPosition(pill);
    pill.classList.remove('hidden');
    const mySeat = getMySeat();
    const p2pCnt = Array.from(rtcPeers.values()).filter(x => x.connected).length;
    const rtt = isHost
      ? (currentRoom.seats.find(s => s.occupied && !s.isHost && !s.disconnected)?.rttMs || 2)
      : (currentRoom.myRttMs || 8);
    const chanTag = currentRoom.netType === 'lan'
      ? (lanWsConnected ? 'LAN直连' : '同网直连')
      : (p2pCnt > 0 ? 'WebRTC P2P' : '云信令直通');
    const offlineList = getOfflineSeats();
    const offlineTag = offlineList.length > 0
      ? `<button type="button" id="zll-pill-offline-expand" title="点击展开掉线提示条" style="border:1px solid rgba(251,191,36,0.5); background:rgba(245,158,11,0.2); color:#FDE68A; border-radius:999px; padding:2px 8px; font-size:10px; font-weight:900; cursor:pointer;">🤖 ${offlineList.length}人AI代管</button>`
      : '';
    const pauseBtnStyle = matchPaused
      ? 'border:1px solid rgba(52,211,153,0.65); background:linear-gradient(135deg,rgba(16,185,129,0.9),rgba(5,150,105,0.9)); color:#FFFFFF;'
      : 'border:1px solid rgba(251,191,36,0.55); background:rgba(245,158,11,0.18); color:#FDE047;';
    const pauseBtnLabel = matchPaused ? '▶️ 恢复' : '⏸️ 暂停';
    const seatLabel = mySeat ? `${mySeat.seatIdx + 1}P${isHost ? '·主持' : ''}` : '观战';

    pill.innerHTML =
      `<span style="color:${matchPaused ? '#FBBF24' : '#34D399'};">● ${matchPaused ? '已暂停' : '联机中'} #${escapeHtml(currentRoom.roomCode)}</span>` +
      `<span>${escapeHtml(seatLabel)}</span>` +
      `<span style="color:#38BDF8;">${chanTag} · ${rtt}ms</span>` +
      offlineTag +
      `<button type="button" id="zll-ingame-pause-btn" style="${pauseBtnStyle} border-radius:999px; padding:3px 10px; font-size:11px; font-weight:900; cursor:pointer; transition:transform 0.12s ease;">${pauseBtnLabel}</button>`;

    const pauseBtn = document.getElementById('zll-ingame-pause-btn');
    if (pauseBtn) {
      pauseBtn.onclick = () => {
        requestPause(!matchPaused, matchPaused ? '玩家恢复对局' : '玩家发起暂停');
      };
    }
    const expBtn = document.getElementById('zll-pill-offline-expand');
    if (expBtn) {
      expBtn.onclick = () => {
        offlineBannerCollapsed = false;
        renderOfflineBanner();
      };
    }
  }

  function renderOfflineBanner() {
    let banner = document.getElementById('zll-offline-banner');
    const offlineList = getOfflineSeats();
    if (!currentRoom || currentRoom.status !== 'playing' || matchPaused || offlineList.length === 0 || offlineBannerCollapsed) {
      if (banner) banner.style.display = 'none';
      return;
    }
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'zll-offline-banner';
      banner.style.cssText = 'position:fixed; top:68px; left:50%; transform:translateX(-50%); z-index:70; max-width:min(92vw, 720px); background:linear-gradient(135deg, rgba(15,23,42,0.92), rgba(30,27,20,0.92)); color:#F8FAFC; border:1.5px solid rgba(245,158,11,0.62); border-radius:14px; padding:9px 14px; box-shadow:0 14px 36px rgba(0,0,0,0.48), 0 0 0 1px rgba(253,224,71,0.12) inset; backdrop-filter:blur(14px); display:flex; align-items:center; justify-content:center; gap:10px; flex-wrap:wrap; font-size:12px; font-weight:800;';
      document.body.appendChild(banner);
    }
    banner.style.top = currentRoom.mode === 'tycoon' ? '128px' : (currentRoom.mode === 'gomoku' ? '92px' : '68px');
    banner.style.display = 'flex';
    const names = offlineList.map(s => s.nickname).join('、');
    banner.innerHTML =
      `<span style="display:inline-flex; align-items:center; gap:7px;">` +
      `<span style="width:8px; height:8px; border-radius:50%; background:#F59E0B; box-shadow:0 0 10px #F59E0B; flex-shrink:0;"></span>` +
      `<span><strong style="color:#FDE047;">${escapeHtml(names)}</strong> 已掉线，当前由 AI 临时接管</span>` +
      `</span>` +
      `<span style="display:inline-flex; align-items:center; gap:6px;">` +
      `<button type="button" id="zll-banner-pause-btn" style="border:1px solid rgba(253,224,71,0.7); background:linear-gradient(135deg,#F59E0B,#D97706); color:#1C1917; border-radius:999px; padding:4px 12px; font-size:11px; font-weight:900; cursor:pointer; white-space:nowrap;">⏸️ 发起暂停等待重连</button>` +
      `<button type="button" id="zll-banner-collapse-btn" style="border:1px solid rgba(148,163,184,0.35); background:rgba(255,255,255,0.08); color:#CBD5E1; border-radius:999px; padding:4px 10px; font-size:11px; font-weight:800; cursor:pointer; white-space:nowrap;">收起</button>` +
      `</span>`;

    const pauseBtn = document.getElementById('zll-banner-pause-btn');
    if (pauseBtn) {
      pauseBtn.onclick = () => {
        requestPause(true, `等待【${names}】重连`);
      };
    }
    const collapseBtn = document.getElementById('zll-banner-collapse-btn');
    if (collapseBtn) {
      collapseBtn.onclick = () => {
        offlineBannerCollapsed = true;
        renderOfflineBanner();
      };
    }
  }

  function renderPauseOverlay() {
    let overlay = document.getElementById('zll-match-pause-overlay');
    if (!currentRoom || currentRoom.status !== 'playing' || !matchPaused) {
      if (overlay) overlay.style.display = 'none';
      return;
    }
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'zll-match-pause-overlay';
      overlay.style.cssText = 'position:fixed; inset:0; z-index:9600; background:rgba(6,10,22,0.74); backdrop-filter:blur(10px); display:flex; align-items:center; justify-content:center; padding:16px;';
      document.body.appendChild(overlay);
    }
    overlay.style.display = 'flex';

    const offlineList = getOfflineSeats();
    const allReconnected = !!(pauseInfo.hadOfflineAtPause && offlineList.length === 0);
    const seatRowsHtml = (currentRoom.seats || []).map(s => {
      const isMe = (s.occupied && !s.disconnected && s.peerId === myPeerId);
      let badgeBg = 'rgba(148,163,184,0.18)';
      let badgeColor = '#94A3B8';
      let badgeText = '🤖 AI 席位';
      if (s.disconnected) {
        badgeBg = 'rgba(245,158,11,0.22)';
        badgeColor = '#FBBF24';
        badgeText = '🟠 已掉线 · 等待重连 (AI待接管)';
      } else if (s.occupied && !s.isAI) {
        if (s.isHost) {
          badgeBg = 'rgba(234,179,8,0.22)';
          badgeColor = '#FDE047';
          badgeText = '👑 在线 · 当前主持';
        } else {
          badgeBg = 'rgba(16,185,129,0.2)';
          badgeColor = '#34D399';
          badgeText = '🟢 在线';
        }
      }
      const dispNick = s.disconnected ? (s.lastNickname || s.nickname || `${s.seatIdx + 1}P`) : (s.nickname || `${s.seatIdx + 1}P`);
      return `<div style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:8px 12px; border-radius:10px; background:rgba(255,255,255,0.04); border:1px solid ${s.disconnected ? 'rgba(245,158,11,0.42)' : 'rgba(148,163,184,0.16)'};">` +
        `<div style="display:flex; align-items:center; gap:8px; min-width:0;">` +
        `<span style="font-size:11px; font-weight:900; color:#F59E0B;">${s.seatIdx + 1}P</span>` +
        `<span style="font-size:13px; font-weight:800; color:#F8FAFC; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(dispNick)}${isMe ? ' (你)' : ''}</span>` +
        `</div>` +
        `<span style="font-size:11px; font-weight:800; padding:2px 9px; border-radius:999px; background:${badgeBg}; color:${badgeColor}; white-space:nowrap;">${badgeText}</span>` +
        `</div>`;
    }).join('');

    const reconnectedTipHtml = allReconnected
      ? `<div style="margin-bottom:14px; padding:9px 12px; border-radius:10px; background:rgba(16,185,129,0.18); border:1px solid rgba(52,211,153,0.45); color:#6EE7B7; font-size:12px; font-weight:800; text-align:center;">✨ 掉线玩家已全部重连归队，点击下方按钮即可一键恢复对局！</div>`
      : '';

    overlay.innerHTML =
      `<div style="width:min(92vw, 520px); background:linear-gradient(155deg, rgba(17,24,39,0.97), rgba(32,26,18,0.95)); border:1.5px solid rgba(245,158,11,0.58); border-radius:22px; box-shadow:0 26px 68px rgba(0,0,0,0.68), 0 0 0 1px rgba(253,224,71,0.14) inset; padding:24px 26px; color:#F8FAFC;">` +
      `<div style="text-align:center; margin-bottom:16px;">` +
      `<div style="font-size:30px; line-height:1; margin-bottom:8px;">⏸️</div>` +
      `<div style="font-size:20px; font-weight:900; letter-spacing:0.5px; color:#FDE047;">联机对局已暂停</div>` +
      `<div style="font-size:12px; color:#CBD5E1; margin-top:6px;">${escapeHtml(pauseInfo.reason || '玩家发起暂停')} · 发起人：<strong style="color:#FBBF24;">${escapeHtml(pauseInfo.byNickname || '玩家')}</strong></div>` +
      `</div>` +
      `<div style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:10px 14px; border-radius:12px; background:rgba(245,158,11,0.12); border:1px solid rgba(245,158,11,0.35); margin-bottom:14px;">` +
      `<div>` +
      `<div style="font-size:11px; color:#FDE68A; font-weight:700;">重连房间号（掉线好友凭号入房即可原地续战）</div>` +
      `<div style="font-size:18px; font-family:monospace; font-weight:900; color:#FEF08A; letter-spacing:2px; margin-top:2px;">#${escapeHtml(currentRoom.roomCode)}</div>` +
      `</div>` +
      `<button type="button" id="zll-pause-copy-code-btn" style="border:1px solid rgba(253,224,71,0.55); background:rgba(245,158,11,0.22); color:#FEF08A; border-radius:10px; padding:6px 12px; font-size:12px; font-weight:900; cursor:pointer; white-space:nowrap;">📋 复制房号</button>` +
      `</div>` +
      reconnectedTipHtml +
      `<div style="display:flex; flex-direction:column; gap:7px; margin-bottom:18px; max-height:220px; overflow-y:auto;">${seatRowsHtml}</div>` +
      `<div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">` +
      `<button type="button" id="zll-pause-resume-btn" style="flex:1 1 180px; border:1.5px solid #FDE047; background:linear-gradient(135deg,#F59E0B,#D97706); color:#1C1917; border-radius:12px; padding:11px 16px; font-size:14px; font-weight:900; cursor:pointer; box-shadow:0 8px 24px rgba(245,158,11,0.35);">▶️ 恢复对局</button>` +
      `<button type="button" id="zll-pause-exit-btn" style="flex:1 1 160px; border:1.5px solid rgba(248,113,113,0.65); background:rgba(220,38,38,0.22); color:#FCA5A5; border-radius:12px; padding:11px 16px; font-size:13px; font-weight:900; cursor:pointer;">🚪 退出房间 / 返回大厅</button>` +
      `</div>` +
      `</div>`;

    const copyBtn = document.getElementById('zll-pause-copy-code-btn');
    if (copyBtn) copyBtn.onclick = () => copyRoomCode();
    const resumeBtn = document.getElementById('zll-pause-resume-btn');
    if (resumeBtn) resumeBtn.onclick = () => requestPause(false, '玩家恢复对局');
    const exitBtn = document.getElementById('zll-pause-exit-btn');
    if (exitBtn) {
      exitBtn.onclick = () => {
        if (!confirm('确定要退出当前联机房间并返回大厅吗？')) return;
        exitRoomAndBackToMenu();
      };
    }
  }

  function exitRoomAndBackToMenu() {
    const mode = currentRoom ? currentRoom.mode : null;
    leaveCurrentRoom(false);
    try {
      if (typeof window.backToMenu === 'function') {
        window.backToMenu();
        return;
      }
      if (mode === 'gomoku' && window.GomokuApp && typeof window.GomokuApp.exitToMenu === 'function') {
        window.GomokuApp.exitToMenu();
        return;
      }
      if (mode === 'tycoon' && window.TycoonApp && typeof window.TycoonApp.exitToMenu === 'function') {
        window.TycoonApp.exitToMenu();
        return;
      }
      if (mode === 'aero' && typeof window.returnToMainMenu === 'function') {
        window.returnToMainMenu();
        return;
      }
    } catch (e) {
      console.warn('[MultiplayerApp] exitRoomAndBackToMenu error:', e);
    }
    exitAnyGameToMainMenu();
  }

  function exitAnyGameToMainMenu() {
    ['view-game-aero', 'view-game-gomoku', 'view-game-tycoon'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.add('hidden');
    });
    const menu = document.getElementById('view-menu');
    if (menu) menu.classList.remove('hidden');
  }

  function saveCustomBrokerSetting() {
    const inp = document.getElementById('inp-custom-wss-broker');
    const val = inp ? inp.value.trim() : '';
    customBrokerUrl = val;
    try { localStorage.setItem('zll_custom_wss_broker_v1', val); } catch (e) {}
    if (mqttClient) {
      mqttClient.close();
      mqttClient = null;
      mqttConnected = false;
    }
    ensureMqttConnected();
    showNetToast(val ? `✅ 已切换至自定义信令服务器：${val}` : '✅ 已恢复默认公共免费 P2P 信令节点');
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  // 页面关闭/刷新时尽量即时通知同机或局域网对端，加快掉线 AI 接管与代理主持切换速度
  window.addEventListener('beforeunload', () => {
    if (!currentRoom) return;
    try {
      if (currentRoom.status === 'playing') {
        const mySeat = getMySeat();
        const pkt = { type: 'peer_leave_room', isHostLeaving: isHost, seatIdx: mySeat ? mySeat.seatIdx : -1 };
        if (isHost) broadcastToRoom(pkt);
        else if (currentRoom.hostPeerId) sendToPeer(currentRoom.hostPeerId, pkt);
      } else if (isHost) {
        broadcastToRoom({ type: 'room_closed', roomCode: currentRoom.roomCode });
        broadcastRoomDown(currentRoom.roomCode, currentRoom.netType);
      } else if (currentRoom.hostPeerId) {
        sendToPeer(currentRoom.hostPeerId, { type: 'peer_leave_room' });
      }
    } catch (e) {}
  });

  // 启动时初始化同机通道并填充默认昵称
  window.addEventListener('DOMContentLoaded', () => {
    initBroadcastChannel();
    ['inp-wizard-nickname', 'inp-online-nickname', 'inp-lan-nickname'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = myNickname;
    });
    const bInp = document.getElementById('inp-custom-wss-broker');
    if (bInp && customBrokerUrl) bInp.value = customBrokerUrl;
    const lanIpInp = document.getElementById('inp-lan-ip-endpoint');
    if (lanIpInp && lanHostEndpoint) lanIpInp.value = lanHostEndpoint;
  });

  window.MultiplayerApp = {
    getPeerId: () => myPeerId,
    getNickname: () => myNickname,
    setNickname,
    getRoom: () => currentRoom,
    isHost: () => isHost,
    getMySeat,
    isActiveMultiplayer,
    createRoomFromWizard,
    joinRoomByCode,
    leaveCurrentRoom,
    notifyMyCharacterChanged,
    toggleGuestReady,
    hostKickSeat,
    hostStartMatch,
    sendRoomChat,
    copyRoomCode,
    refreshOnlineLobby,
    refreshLanLobby,
    connectLanServer,
    saveCustomBrokerSetting,
    sendGameCmd,
    registerGameHandler: (mode, fn) => { gameHandlers[mode] = fn; },
    registerSnapshotProvider: (mode, fn) => { snapshotProviders[mode] = fn; },
    isMatchPaused,
    requestPause,
    isSeatOfflineAI,
    getOfflineSeats,
    simulatePeerDisconnectForTest,
    simulatePeerReconnectForTest,
    showNetToast
  };
})();
