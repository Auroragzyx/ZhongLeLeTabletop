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
      this.closedManually = false;
    }

    connect() {
      this.closedManually = false;
      this._cleanupSocket();
      const url = this.urls[this.urlIdx % this.urls.length];
      try {
        this.ws = new WebSocket(url, 'mqtt');
        this.ws.binaryType = 'arraybuffer';
      } catch (e) {
        this._scheduleReconnect();
        return;
      }

      const connectTimeout = setTimeout(() => {
        if (!this.connected && this.ws) {
          try { this.ws.close(); } catch (e) {}
        }
      }, 6000);

      this.ws.onopen = () => {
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

      this.ws.onmessage = (ev) => {
        if (!(ev.data instanceof ArrayBuffer)) return;
        const chunk = new Uint8Array(ev.data);
        const merged = new Uint8Array(this.rxBuf.length + chunk.length);
        merged.set(this.rxBuf, 0);
        merged.set(chunk, this.rxBuf.length);
        this.rxBuf = merged;
        this._parsePackets(connectTimeout);
      };

      this.ws.onerror = () => {};

      this.ws.onclose = () => {
        clearTimeout(connectTimeout);
        const wasConnected = this.connected;
        this.connected = false;
        if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
        if (wasConnected && this.onStatusChange) this.onStatusChange(false, url);
        if (!this.closedManually) {
          this.urlIdx = (this.urlIdx + 1) % this.urls.length;
          this._scheduleReconnect();
        }
      };
    }

    _parsePackets(connectTimeout) {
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
          clearTimeout(connectTimeout);
          if (body.length >= 2 && body[1] === 0) {
            this.connected = true;
            if (this.onStatusChange) this.onStatusChange(true, this.urls[this.urlIdx % this.urls.length]);
            this.subs.forEach(t => this._sendSubscribe(t));
            if (this.pingTimer) clearInterval(this.pingTimer);
            this.pingTimer = setInterval(() => {
              if (this.connected) this._sendRaw(new Uint8Array([0xC0, 0x00]));
            }, 20000);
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
        if (this.seenIds.has(obj._chunkId)) return;
        let entry = this.partialMap.get(obj._chunkId);
        if (!entry) {
          entry = { total: obj._tot, parts: new Map(), ts: now };
          this.partialMap.set(obj._chunkId, entry);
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

  // 网络通道实例
  let bcChannel = null;
  let lanWs = null;
  let lanWsConnected = false;
  let lanHostEndpoint = '127.0.0.1:7777';
  let lanServerIps = [];

  let mqttClient = null;
  let mqttConnected = false;
  let activeBrokerUrl = '';

  // WebRTC PeerConnections: peerId -> { pc, dc, isPolite }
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
  const peerLastSeen = new Map();

  // 游戏层注册的事件处理器
  const gameHandlers = {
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
          chunker.ingestRaw(ev.data);
        }
      };
    } catch (e) {}
  }

  // 连接本地或指定局域网 IP 的 lan_server.py WebSocket
  function connectLanServer(endpoint, silent = true) {
    if (endpoint && endpoint.trim()) {
      lanHostEndpoint = endpoint.trim().replace(/^https?:\/\//i, '').replace(/^ws:\/\//i, '').replace(/\/.*$/, '');
      if (!lanHostEndpoint.includes(':')) lanHostEndpoint += ':7777';
    }
    if (lanWs) {
      try { lanWs.onclose = null; lanWs.close(); } catch (e) {}
      lanWs = null;
      lanWsConnected = false;
    }
    const wsUrl = `ws://${lanHostEndpoint}/ws`;
    try {
      lanWs = new WebSocket(wsUrl);
    } catch (e) {
      updateLobbyConnectionLabels();
      return;
    }

    lanWs.onopen = () => {
      lanWsConnected = true;
      lanWs.send(JSON.stringify({ sys: 'hello', peerId: myPeerId }));
      lanWs.send(JSON.stringify({ sys: 'list_rooms' }));
      if (isHost && currentRoom && currentRoom.netType === 'lan') {
        broadcastRoomAnnouncement();
      }
      updateLobbyConnectionLabels();
      if (!silent) showNetToast(`📶 已连接局域网主机节点 ${lanHostEndpoint}`);
    };

    lanWs.onmessage = (ev) => {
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

    lanWs.onerror = () => {};
    lanWs.onclose = () => {
      lanWsConnected = false;
      updateLobbyConnectionLabels();
    };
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
    entry = { pc, dc: null, connected: false };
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

  async function handleRtcSignal(fromPeerId, payload) {
    if (typeof RTCPeerConnection === 'undefined') return;
    try {
      if (payload.type === 'rtc_offer' && payload.sdp) {
        const entry = initiateWebRtcToPeer(fromPeerId, false);
        if (!entry) return;
        await entry.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        sendSignalingOnly(fromPeerId, { type: 'rtc_answer', sdp: entry.pc.localDescription });
      } else if (payload.type === 'rtc_answer' && payload.sdp) {
        const entry = rtcPeers.get(fromPeerId);
        if (entry && entry.pc && entry.pc.signalingState === 'have-local-offer') {
          await entry.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        }
      } else if (payload.type === 'rtc_ice' && payload.candidate) {
        const entry = rtcPeers.get(fromPeerId);
        if (entry && entry.pc) {
          await entry.pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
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

    frames.forEach(raw => {
      let sentFast = false;
      if (currentRoom && currentRoom.netType === 'lan') {
        if (bcChannel) {
          try { bcChannel.postMessage(raw); } catch (e) {}
        }
        if (lanWsConnected && lanWs && lanWs.readyState === WebSocket.OPEN) {
          try { lanWs.send(raw); sentFast = true; } catch (e) {}
        }
      }
      if (hasOpenDc) {
        try { rtc.dc.send(raw); sentFast = true; } catch (e) {}
      }
      // 若尚未建立 WebRTC DataChannel 或处于对称 NAT，自动通过 MQTT 点对点信箱保底送达（幂等去重不会重复执行）
      if (!sentFast && mqttConnected && mqttClient) {
        mqttClient.publish(`${TOPIC_PREFIX}/peer/${targetPeerId}`, raw);
      } else if (currentRoom && currentRoom.netType === 'lan' && !lanWsConnected && mqttConnected && mqttClient) {
        mqttClient.publish(`${TOPIC_PREFIX}/peer/${targetPeerId}`, raw);
      }
    });
  }

  // 向房间内除自己以外的所有真人成员广播数据包
  function broadcastToRoom(payload, excludePeerId = null) {
    if (!currentRoom) return;
    const targets = new Set();
    currentRoom.seats.forEach(s => {
      if (s.occupied && !s.isAI && s.peerId && s.peerId !== myPeerId && s.peerId !== excludePeerId) {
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

    // 5) 房主回复加入结果（客机处理）
    if (p.type === 'join_ack') {
      if (pendingJoinTimer) { clearTimeout(pendingJoinTimer); pendingJoinTimer = null; }
      pendingJoinCode = null;
      if (!p.ok) {
        showNetToast(`⚠️ 无法加入房间：${p.reason || '房间已满或已开局'}`);
        return;
      }
      isHost = false;
      currentRoom = p.room;
      if (mqttClient && currentRoom.roomCode) {
        mqttClient.subscribe(`${TOPIC_PREFIX}/room/${currentRoom.roomCode}`);
      }
      closeModalSafe('modal-online-lobby');
      closeModalSafe('modal-lan-lobby');
      closeModalSafe('modal-wizard');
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
        // 检查自己是否被移出
        const stillIn = currentRoom.seats.some(s => s.peerId === myPeerId);
        if (!stillIn) {
          leaveCurrentRoom(true);
          showNetToast('⚠️ 你已被房主移出房间。');
          return;
        }
        renderWaitingRoomModal();
      }
      return;
    }

    if (p.type === 'guest_update' && isHost) {
      const seat = currentRoom.seats.find(s => s.peerId === env.from);
      if (!seat) return;
      if (typeof p.ready === 'boolean') seat.ready = p.ready;
      if (p.nickname) seat.nickname = String(p.nickname).trim().slice(0, 12) || seat.nickname;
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
        leaveCurrentRoom(true);
        showNetToast(wasPlaying ? '⚠️ 房主已结束并解散本场联机对局。' : '⚠️ 房主已解散该联机房间。');
        if (wasPlaying) exitAnyGameToMainMenu();
      }
      return;
    }

    // 7) 房主下发开局指令！
    if (p.type === 'match_start' && !isHost && env.from === currentRoom.hostPeerId) {
      currentRoom = p.room;
      currentRoom.status = 'playing';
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

    // 9) 席位掉线转为 AI 接管通知
    if (p.type === 'seat_ai_takeover' && typeof p.seatIdx === 'number') {
      const seat = currentRoom.seats[p.seatIdx];
      if (seat) {
        seat.isAI = true;
        seat.aiTakeover = true;
      }
      applyInGameSeatTakeover(p.seatIdx, p.nickname || '离线玩家');
      return;
    }
  }

  function handleGuestJoinRequest(guestPeerId, req) {
    if (currentRoom.status !== 'waiting') {
      sendSignalingOnly(guestPeerId, { type: 'join_ack', ok: false, reason: '该房间对局已经开始' });
      return;
    }
    let existing = currentRoom.seats.find(s => s.peerId === guestPeerId);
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
      freeSeat.occupied = true;
      freeSeat.isAI = false;
      freeSeat.peerId = guestPeerId;
      freeSeat.nickname = (req.nickname || '玩家').slice(0, 12);
      freeSeat.charId = assignedChar;
      freeSeat.ready = true;
      freeSeat.rttMs = 12;
      existing = freeSeat;
      appendRoomChatLine('系统', `🎉 【${freeSeat.nickname}】加入了房间（${freeSeat.seatIdx + 1}P 席位）！`);
    }

    peerLastSeen.set(guestPeerId, Date.now());
    sendSignalingOnly(guestPeerId, { type: 'join_ack', ok: true, room: currentRoom });
    // 发起 WebRTC P2P 直连握手
    initiateWebRtcToPeer(guestPeerId, true);
    syncRoomStateToAll();
    broadcastRoomAnnouncement();
  }

  function handlePeerDisconnected(peerId) {
    if (!currentRoom) return;
    closeRtcPeer(peerId);
    if (!isHost && peerId === currentRoom.hostPeerId) {
      const wasPlaying = currentRoom.status === 'playing';
      leaveCurrentRoom(true);
      showNetToast('⚠️ 与房主的连接已断开。');
      if (wasPlaying) exitAnyGameToMainMenu();
      return;
    }
    if (isHost) {
      const seat = currentRoom.seats.find(s => s.occupied && s.peerId === peerId);
      if (!seat) return;
      const oldNick = seat.nickname;
      if (currentRoom.status === 'waiting') {
        resetSeatToEmptyAI(seat);
        appendRoomChatLine('系统', `👋 【${oldNick}】离开了准备房间。`);
        syncRoomStateToAll();
        broadcastRoomAnnouncement();
      } else {
        // 对局进行中掉线：无缝切换为房主权威 AI 接管！
        seat.occupied = false;
        seat.isAI = true;
        seat.aiTakeover = true;
        seat.peerId = null;
        broadcastToRoom({ type: 'seat_ai_takeover', seatIdx: seat.seatIdx, nickname: oldNick });
        applyInGameSeatTakeover(seat.seatIdx, oldNick);
      }
    }
  }

  function applyInGameSeatTakeover(seatIdx, oldNick) {
    showNetToast(`🤖 【${oldNick}】已离线，该席位由 AI 无缝自动接管！`);
    if (!currentRoom) return;
    const handler = gameHandlers[currentRoom.mode];
    if (typeof handler === 'function') {
      handler('__seat_takeover__', { seatIdx, nickname: oldNick }, 'system');
    }
  }

  function resetSeatToEmptyAI(seat) {
    const roster = window.GLOBAL_CHIBI_ROSTER || [];
    const fallbackChar = roster[seat.seatIdx % Math.max(1, roster.length)]?.id || 'char2';
    seat.occupied = false;
    seat.isAI = true;
    seat.aiTakeover = false;
    seat.peerId = null;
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
    if (!card || !card.roomCode || card.status !== 'waiting') return;
    card._seenAt = Date.now();
    if (viaTag) card._via = viaTag;
    if (kind === 'lan') {
      discoveredLanRooms.set(card.roomCode, card);
      renderLanLobbyList();
    } else {
      discoveredOnlineRooms.set(card.roomCode, card);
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
          if (s.occupied && !s.isAI && s.peerId && s.peerId !== myPeerId) {
            sendToPeer(s.peerId, { type: 'net_ping', sentTs: now });
            const last = peerLastSeen.get(s.peerId) || now;
            if (now - last > 18000) {
              handlePeerDisconnected(s.peerId);
            }
          }
        });
      } else if (currentRoom.hostPeerId) {
        sendToPeer(currentRoom.hostPeerId, { type: 'net_ping', sentTs: now });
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
      return {
        maxSeats: Math.max(2, Math.min(6, pCount)),
        ruleSummary: `${mapSize}格赛博都市 • ${pCount}人局 • 初始启动金 ⚙️${startCash.toLocaleString()}`,
        rules: { mapSize, playerCount: pCount, startCash }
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
        const defaultEp = (window.location.protocol.startsWith('http') && window.location.host) ? window.location.host : '127.0.0.1:7777';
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
          peerId: myPeerId,
          nickname: myNickname,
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
          peerId: null,
          nickname: mode === 'gomoku' ? '等待玩家加入...' : 'AI 智能补位 (可加入)',
          charId: aiCh.id,
          ready: true,
          isHost: false,
          rttMs: 0
        });
      }
    }

    leaveCurrentRoom(true);
    isHost = true;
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
    const code = String(rawCode || '').trim().replace(/\s+/g, '');
    if (!code) {
      showNetToast('⚠️ 请输入有效的 6 位房间号！');
      return;
    }
    initBroadcastChannel();
    if (netTypeHint === 'lan') {
      if (!lanWsConnected) {
        const epInp = document.getElementById('inp-lan-ip-endpoint');
        const ep = (epInp && epInp.value.trim()) ? epInp.value.trim() : lanHostEndpoint;
        connectLanServer(ep, true);
      }
      ensureMqttConnected();
    } else {
      ensureMqttConnected();
    }

    const nickEl = document.getElementById(netTypeHint === 'lan' ? 'inp-lan-nickname' : 'inp-online-nickname');
    if (nickEl && nickEl.value.trim()) {
      setNickname(nickEl.value.trim());
    }
    const myChar = window.CharacterAppearance ? window.CharacterAppearance.getSelected().id : 'char1';

    pendingJoinCode = code;
    if (pendingJoinTimer) clearTimeout(pendingJoinTimer);
    showNetToast(`🔌 正在连接房间 #${code} ...`);

    const sendReq = () => {
      if (mqttClient && mqttConnected) {
        mqttClient.subscribe(`${TOPIC_PREFIX}/room/${code}`);
      }
      sendSignalingOnly(hostPeerIdHint || '*', {
        type: 'join_req',
        roomCode: code,
        nickname: myNickname,
        charId: myChar
      }, code);
    };

    sendReq();
    // 1.1秒后若信令刚连上自动补发一次握手，提高冷启动首连成功率
    setTimeout(() => {
      if (pendingJoinCode === code && !currentRoom) sendReq();
    }, 1100);

    pendingJoinTimer = setTimeout(() => {
      if (pendingJoinCode === code && !currentRoom) {
        pendingJoinCode = null;
        showNetToast(`⚠️ 未能连入房间 #${code}，请确认房间号正确且房主仍在等待大厅中。`);
      }
    }, 6500);
  }

  function leaveCurrentRoom(silent = false) {
    stopRoomHeartbeat();
    if (currentRoom) {
      const oldCode = currentRoom.roomCode;
      const oldNet = currentRoom.netType;
      if (isHost) {
        broadcastToRoom({ type: 'room_closed', roomCode: oldCode });
        broadcastRoomDown(oldCode, oldNet);
      } else if (currentRoom.hostPeerId) {
        sendToPeer(currentRoom.hostPeerId, { type: 'peer_leave_room' });
      }
    }
    closeAllRtcPeers();
    currentRoom = null;
    isHost = false;
    MatchRNG.disable();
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
        s.nickname = 'AI';
        if (remainingChars.length > 0) {
          s.charId = remainingChars[remCursor % remainingChars.length].id;
          remCursor++;
        }
      }
    });

    currentRoom.status = 'playing';
    broadcastRoomDown(currentRoom.roomCode, currentRoom.netType);

    const matchSeed = ((Date.now() & 0x7FFFFFFF) ^ Math.floor(Math.random() * 0x7FFFFFFF)) >>> 0;
    let customMapProject = null;
    if (currentRoom.mode === 'tycoon' && window.TycoonApp && typeof TycoonApp.exportCleanProjectForSync === 'function') {
      try {
        customMapProject = await TycoonApp.exportCleanProjectForSync(currentRoom.rules.mapSize);
      } catch (e) {}
    }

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
    return currentRoom.seats.find(s => s.occupied && s.peerId === myPeerId) || null;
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
      const defaultEp = (window.location.protocol.startsWith('http') && window.location.host) ? window.location.host : lanHostEndpoint;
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

  function renderOnlineLobbyList() {
    const tbody = document.getElementById('online-lobby-tbody');
    if (!tbody) return;
    const now = Date.now();
    const list = Array.from(discoveredOnlineRooms.values()).filter(r => now - (r._seenAt || 0) <= 16000);
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="padding:28px 12px; text-align:center; color:#78716C; font-weight:700;">
        🌐 当前暂无公开等待中的房间<br>
        <span style="font-size:11px; font-weight:600;">可在上方直接输入好友发来的 <b>6 位房间码</b> 加入，或点击右下角「➕ 创建联机房间」开房！</span>
      </td></tr>`;
      return;
    }
    tbody.innerHTML = list.map(r => `
      <tr style="border-bottom: 1px solid rgba(148,163,184,0.2);">
        <td style="padding: 10px 8px;">
          <div class="night-text-main" style="font-weight: 900; font-size: 13px;">${escapeHtml(r.roomName)} <span style="font-family:monospace; font-size:11px; color:#D97706;">#${escapeHtml(r.roomCode)}</span></div>
          <div class="night-subtext" style="font-size: 10px; color: #78716C;">房主: ${escapeHtml(r.hostName || '玩家')} • ${escapeHtml(r.ruleSummary || '')}</div>
        </td>
        <td style="padding: 10px 8px; color: #D97706; font-weight: 800;">${escapeHtml(r.modeLabel || '')}</td>
        <td style="padding: 10px 8px; font-weight: 800;">${r.humanCount || 1} / ${r.maxSeats || 4}</td>
        <td style="padding: 10px 8px; color: #10B981; font-family: monospace; font-weight: 800;">P2P直连</td>
        <td style="padding: 10px 8px; text-align: right;">
          <button onclick="MultiplayerApp.joinRoomByCode('${escapeHtml(r.roomCode)}', 'online', '${escapeHtml(r.hostPeerId || '')}')" class="primary-gold-btn" style="padding: 5px 14px; font-size: 11px;">加入房间</button>
        </td>
      </tr>
    `).join('');
  }

  function renderLanLobbyList() {
    const box = document.getElementById('lan-lobby-room-list');
    if (!box) return;
    const now = Date.now();
    const list = Array.from(discoveredLanRooms.values()).filter(r => now - (r._seenAt || 0) <= 16000);
    if (list.length === 0) {
      box.innerHTML = `<div class="night-card-bg" style="padding:22px 16px; border-radius:14px; border:1px dashed rgba(217,119,6,0.4); text-align:center; color:#78716C; font-size:12px; line-height:1.6;">
        📶 <b>正在监听同一 WiFi / 本机局域网广播...</b><br>
        • 同电脑测试：另开一个游戏窗口点击「开始游戏 ➔ 创建局域网房间」，此处会自动秒出房间！<br>
        • 跨电脑离线 WiFi：房主双击运行根目录 <code>启动局域网主机.bat</code>，客机在上方填入房主局域网 <code>IP:7777</code> 即可 2ms 极速直连！
      </div>`;
      return;
    }
    box.innerHTML = list.map(r => `
      <div class="menu-card-btn" style="padding: 12px 14px; margin-bottom: 8px;">
        <div style="display: flex; align-items: center; gap: 12px;">
          <span style="font-size: 24px;">${r.mode === 'tycoon' ? '⚙️' : (r.mode === 'gomoku' ? '✨' : '✈️')}</span>
          <div>
            <div class="night-text-main" style="font-size: 14px; font-weight: 900; color: #292524;">
              ${escapeHtml(r.roomName)} <span style="font-family:monospace; color:#EA580C;">#${escapeHtml(r.roomCode)}</span>
            </div>
            <div class="night-subtext" style="font-size: 11px; color: #78716C;">
              ${escapeHtml(r.modeLabel || '')} • 人数 ${r.humanCount || 1}/${r.maxSeats || 4} • ${escapeHtml(r.ruleSummary || '')}
            </div>
          </div>
        </div>
        <button onclick="MultiplayerApp.joinRoomByCode('${escapeHtml(r.roomCode)}', 'lan', '${escapeHtml(r.hostPeerId || '')}')" class="primary-gold-btn" style="padding: 6px 14px; font-size: 12px; white-space:nowrap;">直连加入</button>
      </div>
    `).join('');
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
      const roster = window.GLOBAL_CHIBI_ROSTER || [];
      seatsEl.innerHTML = currentRoom.seats.map(s => {
        const ch = roster.find(c => c.id === s.charId) || roster[0] || { name: '角色', title: '', avatar: 'assets/characters/char1_avatar.png', color: '#9333EA' };
        const isMe = (s.occupied && s.peerId === myPeerId);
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
          actionBtns.push(`<button type="button" onclick="CharacterAppearance.openModal()" class="primary-gold-btn" style="padding:4px 10px; font-size:11px; background:linear-gradient(135deg,#9333EA,#7E22CE); border-color:#D8B4FE; color:#FFF;">👤 更换人物</button>`);
        } else if (isHost && s.occupied && !s.isHost) {
          actionBtns.push(`<button type="button" onclick="MultiplayerApp.hostKickSeat(${s.seatIdx})" class="glass-btn" style="padding:3px 8px; font-size:10px; color:#DC2626;">移出</button>`);
        }

        return `<div class="night-card-bg" style="padding:10px 12px; border-radius:12px; background:${isMe ? 'linear-gradient(135deg,rgba(250,245,255,0.95),rgba(254,243,199,0.85))' : '#F8F5EE'}; border:1.5px solid ${isMe ? '#9333EA' : (s.occupied ? '#F59E0B' : 'rgba(148,163,184,0.35)')}; display:flex; align-items:center; justify-content:space-between; gap:10px;">
          <div style="display:flex; align-items:center; gap:10px; min-width:0;">
            <img src="${ch.avatar}" alt="${ch.name}" style="width:42px; height:42px; border-radius:10px; object-fit:contain; background:#FFF; border:1.5px solid ${ch.color || '#9333EA'}; flex-shrink:0; opacity:${s.occupied ? '1' : '0.65'};">
            <div style="min-width:0;">
              <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                <span style="font-size:11px; font-weight:900; color:#B45309;">${s.seatIdx + 1}P</span>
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

  function updateInGameNetBadge() {
    let pill = document.getElementById('zll-ingame-net-pill');
    if (!currentRoom || currentRoom.status !== 'playing') {
      if (pill) pill.classList.add('hidden');
      return;
    }
    if (!pill) {
      pill = document.createElement('div');
      pill.id = 'zll-ingame-net-pill';
      pill.style.cssText = 'position:fixed; bottom:12px; left:14px; z-index:45; background:rgba(15,23,42,0.88); color:#E2E8F0; border:1px solid rgba(56,189,248,0.45); border-radius:999px; padding:4px 12px; font-size:11px; font-weight:800; display:flex; align-items:center; gap:8px; pointer-events:none; backdrop-filter:blur(8px);';
      document.body.appendChild(pill);
    }
    pill.classList.remove('hidden');
    const mySeat = getMySeat();
    const p2pCnt = Array.from(rtcPeers.values()).filter(x => x.connected).length;
    const rtt = isHost
      ? (currentRoom.seats.find(s => s.occupied && !s.isHost)?.rttMs || 2)
      : (currentRoom.myRttMs || 8);
    const chanTag = currentRoom.netType === 'lan'
      ? (lanWsConnected ? 'LAN直连' : '同网直连')
      : (p2pCnt > 0 ? 'WebRTC P2P' : '云信令直通');
    pill.innerHTML = `<span style="color:#34D399;">● 联机中 #${escapeHtml(currentRoom.roomCode)}</span><span>${mySeat ? (mySeat.seatIdx + 1) + 'P' : '观战'}</span><span style="color:#38BDF8;">${chanTag} · ${rtt}ms</span>`;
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

  // 启动时初始化同机通道并填充默认昵称
  window.addEventListener('DOMContentLoaded', () => {
    initBroadcastChannel();
    ['inp-wizard-nickname', 'inp-online-nickname', 'inp-lan-nickname'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = myNickname;
    });
    const bInp = document.getElementById('inp-custom-wss-broker');
    if (bInp && customBrokerUrl) bInp.value = customBrokerUrl;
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
    showNetToast
  };
})();
