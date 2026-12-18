#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
《众乐乐桌游》纯标准库零依赖局域网联机主机服务 (LAN Host & WebSocket Relay + Static HTTP)
许可说明：100% 原生 Python 标准库实现，零第三方收费依赖，可自由免费商用与打包分发。
默认端口：7777 (同时支持 HTTP 网页直连 http://<局域网IP>:7777 与 WebSocket ws://<局域网IP>:7777/ws)
"""

import base64
import hashlib
import json
import mimetypes
import os
import socket
import struct
import sys
import threading
import time
import urllib.parse

WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
ROOT_DIR = os.path.dirname(os.path.abspath(__file__))


def get_lan_ips():
    ips = []
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127.") and ip not in ips:
                ips.append(ip)
    except Exception:
        pass
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        if ip and not ip.startswith("127.") and ip not in ips:
            ips.insert(0, ip)
    except Exception:
        pass
    if not ips:
        ips.append("127.0.0.1")
    return ips


class LanRelayHub:
    def __init__(self, port=7777):
        self.port = port
        self.lock = threading.Lock()
        self.clients = {}       # conn -> {"peerId": str, "addr": str}
        self.peer_map = {}      # peerId -> conn
        self.rooms = {}         # roomCode -> roomDict

    def register_peer(self, conn, peer_id):
        with self.lock:
            if conn in self.clients:
                old_id = self.clients[conn].get("peerId")
                if old_id and self.peer_map.get(old_id) is conn:
                    del self.peer_map[old_id]
                self.clients[conn]["peerId"] = peer_id
                self.peer_map[peer_id] = conn

    def remove_conn(self, conn):
        left_peer = None
        closed_rooms = []
        with self.lock:
            info = self.clients.pop(conn, None)
            if info:
                left_peer = info.get("peerId")
                if left_peer and self.peer_map.get(left_peer) is conn:
                    del self.peer_map[left_peer]
                for code in list(self.rooms.keys()):
                    if self.rooms[code].get("hostPeerId") == left_peer:
                        closed_rooms.append(code)
                        del self.rooms[code]
        if left_peer:
            self.broadcast_json({"sys": "peer_left", "peerId": left_peer, "closedRooms": closed_rooms})

    def send_ws_text(self, conn, text):
        data = text.encode("utf-8")
        length = len(data)
        header = bytearray([0x81])
        if length < 126:
            header.append(length)
        elif length < 65536:
            header.append(126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(127)
            header.extend(struct.pack("!Q", length))
        try:
            conn.sendall(bytes(header) + data)
            return True
        except Exception:
            return False

    def broadcast_json(self, obj, exclude_conn=None):
        raw = json.dumps(obj, ensure_ascii=False)
        with self.lock:
            targets = [c for c in self.clients.keys() if c is not exclude_conn]
        for c in targets:
            self.send_ws_text(c, raw)

    def send_to_peer(self, target_peer_id, obj):
        raw = json.dumps(obj, ensure_ascii=False)
        with self.lock:
            conn = self.peer_map.get(target_peer_id)
        if conn:
            return self.send_ws_text(conn, raw)
        return False

    def handle_ws_message(self, conn, text):
        try:
            msg = json.loads(text)
        except Exception:
            return
        sys_cmd = msg.get("sys")
        if sys_cmd == "hello":
            peer_id = str(msg.get("peerId") or "")
            if peer_id:
                self.register_peer(conn, peer_id)
            self.send_ws_text(conn, json.dumps({
                "sys": "welcome",
                "lanIps": get_lan_ips(),
                "port": self.port,
                "rooms": list(self.rooms.values())
            }, ensure_ascii=False))
            return

        if sys_cmd == "ping":
            self.send_ws_text(conn, json.dumps({"sys": "pong", "ts": msg.get("ts", 0)}, ensure_ascii=False))
            return

        if sys_cmd == "list_rooms":
            now = time.time()
            with self.lock:
                for k in list(self.rooms.keys()):
                    if now - self.rooms[k].get("_updatedAt", now) > 25:
                        del self.rooms[k]
                room_list = list(self.rooms.values())
            self.send_ws_text(conn, json.dumps({
                "sys": "room_list",
                "lanIps": get_lan_ips(),
                "port": self.port,
                "rooms": room_list
            }, ensure_ascii=False))
            return

        if sys_cmd == "room_announce":
            room = msg.get("room")
            if isinstance(room, dict) and room.get("roomCode"):
                room["_updatedAt"] = time.time()
                room["lanIps"] = get_lan_ips()
                room["lanPort"] = self.port
                with self.lock:
                    self.rooms[room["roomCode"]] = room
                self.broadcast_json({"sys": "room_up", "room": room})
            return

        if sys_cmd == "room_close":
            code = msg.get("roomCode")
            if code:
                with self.lock:
                    self.rooms.pop(code, None)
                self.broadcast_json({"sys": "room_down", "roomCode": code})
            return

        # 普通点对点或广播游戏数据包路由
        to_peer = msg.get("to")
        if to_peer and to_peer != "*":
            self.send_to_peer(to_peer, msg)
        else:
            self.broadcast_json(msg, exclude_conn=conn)


def recv_exact(conn, n):
    buf = bytearray()
    while len(buf) < n:
        chunk = conn.recv(n - len(buf))
        if not chunk:
            return None
        buf.extend(chunk)
    return bytes(buf)


def read_ws_frame(conn):
    head = recv_exact(conn, 2)
    if not head:
        return None, None
    b1, b2 = head[0], head[1]
    opcode = b1 & 0x0F
    masked = (b2 & 0x80) != 0
    length = b2 & 0x7F
    if length == 126:
        ext = recv_exact(conn, 2)
        if not ext:
            return None, None
        length = struct.unpack("!H", ext)[0]
    elif length == 127:
        ext = recv_exact(conn, 8)
        if not ext:
            return None, None
        length = struct.unpack("!Q", ext)[0]
    if length > 16 * 1024 * 1024:
        return None, None
    mask_key = recv_exact(conn, 4) if masked else None
    if masked and not mask_key:
        return None, None
    payload = recv_exact(conn, length) if length > 0 else b""
    if payload is None:
        return None, None
    if masked:
        payload = bytes(b ^ mask_key[i & 3] for i, b in enumerate(payload))
    return opcode, payload


def is_path_under_root(target_path, root_dir=ROOT_DIR):
    try:
        root_real = os.path.normcase(os.path.realpath(root_dir))
        target_real = os.path.normcase(os.path.realpath(target_path))
        root_prefix = root_real if root_real.endswith(os.sep) else (root_real + os.sep)
        return target_real == root_real or target_real.startswith(root_prefix)
    except Exception:
        return False


def serve_http_request(conn, method, raw_path, hub):
    parsed = urllib.parse.urlparse(raw_path)
    path = urllib.parse.unquote(parsed.path or "/")

    if path == "/api/lan-info":
        body = json.dumps({
            "ok": True,
            "ips": get_lan_ips(),
            "port": hub.port,
            "rooms": list(hub.rooms.values())
        }, ensure_ascii=False).encode("utf-8")
        resp = (
            "HTTP/1.1 200 OK\r\n"
            "Content-Type: application/json; charset=utf-8\r\n"
            "Access-Control-Allow-Origin: *\r\n"
            f"Content-Length: {len(body)}\r\n"
            "Connection: close\r\n\r\n"
        ).encode("utf-8") + body
        conn.sendall(resp)
        return

    if path == "/" or path == "":
        path = "/index.html"

    if "\x00" in path:
        msg = b"404 Not Found"
        conn.sendall(
            b"HTTP/1.1 404 Not Found\r\nContent-Length: 13\r\nConnection: close\r\n\r\n" + msg
        )
        return

    safe_rel = os.path.normpath(path.lstrip("/\\"))
    full_path = os.path.abspath(os.path.join(ROOT_DIR, safe_rel))
    if not is_path_under_root(full_path, ROOT_DIR) or not os.path.isfile(full_path):
        msg = b"404 Not Found"
        conn.sendall(
            b"HTTP/1.1 404 Not Found\r\nContent-Length: 13\r\nConnection: close\r\n\r\n" + msg
        )
        return

    ctype, _ = mimetypes.guess_type(full_path)
    if not ctype:
        ctype = "application/octet-stream"
    if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
        ctype += "; charset=utf-8"

    with open(full_path, "rb") as f:
        data = f.read()

    header = (
        "HTTP/1.1 200 OK\r\n"
        f"Content-Type: {ctype}\r\n"
        "Access-Control-Allow-Origin: *\r\n"
        "Cache-Control: no-cache\r\n"
        f"Content-Length: {len(data)}\r\n"
        "Connection: close\r\n\r\n"
    ).encode("utf-8")
    conn.sendall(header)
    if method.upper() != "HEAD":
        conn.sendall(data)


def handle_client_socket(conn, addr, hub):
    conn.settimeout(20.0)
    try:
        raw_req = b""
        while b"\r\n\r\n" not in raw_req and len(raw_req) < 65536:
            chunk = conn.recv(4096)
            if not chunk:
                conn.close()
                return
            raw_req += chunk
        head_bytes, _ = raw_req.split(b"\r\n\r\n", 1)
        lines = head_bytes.decode("utf-8", errors="ignore").split("\r\n")
        if not lines:
            conn.close()
            return
        parts = lines[0].split(" ")
        if len(parts) < 2:
            conn.close()
            return
        method, raw_path = parts[0], parts[1]
        headers = {}
        for ln in lines[1:]:
            if ":" in ln:
                k, v = ln.split(":", 1)
                headers[k.strip().lower()] = v.strip()

        if headers.get("upgrade", "").lower() == "websocket" and "sec-websocket-key" in headers:
            ws_key = headers["sec-websocket-key"]
            accept_val = base64.b64encode(
                hashlib.sha1((ws_key + WS_GUID).encode("utf-8")).digest()
            ).decode("ascii")
            handshake = (
                "HTTP/1.1 101 Switching Protocols\r\n"
                "Upgrade: websocket\r\n"
                "Connection: Upgrade\r\n"
                f"Sec-WebSocket-Accept: {accept_val}\r\n\r\n"
            ).encode("utf-8")
            conn.sendall(handshake)
            conn.settimeout(None)
            with hub.lock:
                hub.clients[conn] = {"peerId": None, "addr": f"{addr[0]}:{addr[1]}"}

            frag_buf = bytearray()
            while True:
                opcode, payload = read_ws_frame(conn)
                if opcode is None:
                    break
                if opcode == 0x8:  # Close
                    break
                elif opcode == 0x9:  # Ping -> Pong
                    pong = bytearray([0x8A, len(payload)]) + payload[:125]
                    conn.sendall(bytes(pong))
                elif opcode in (0x1, 0x0):
                    if opcode == 0x1:
                        text = payload.decode("utf-8", errors="ignore")
                        hub.handle_ws_message(conn, text)
                    else:
                        frag_buf.extend(payload)
            hub.remove_conn(conn)
        else:
            serve_http_request(conn, method, raw_path, hub)
    except Exception:
        hub.remove_conn(conn)
    finally:
        try:
            conn.close()
        except Exception:
            pass


def main():
    port = 7777
    for i, arg in enumerate(sys.argv):
        if arg == "--port" and i + 1 < len(sys.argv):
            try:
                port = int(sys.argv[i + 1])
            except ValueError:
                pass

    hub = LanRelayHub(port=port)
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("0.0.0.0", port))
    srv.listen(64)

    ips = get_lan_ips()
    print("=" * 62)
    print("  《众乐乐桌游》局域网联机直连主机已启动 (0 外部网络依赖)")
    print("=" * 62)
    for ip in ips:
        print(f"  [同一 WiFi 局域网地址]  {ip}:{port}")
        print(f"  [免安装网页直连地址]    http://{ip}:{port}")
    print("-" * 62)
    print("  - 本机与局域网朋友在「局域网联机」输入上方 IP:7777 即可秒进房间")
    print("  - 关闭此窗口即可停止局域网主机广播")
    print("=" * 62)
    sys.stdout.flush()

    try:
        while True:
            conn, addr = srv.accept()
            t = threading.Thread(target=handle_client_socket, args=(conn, addr, hub), daemon=True)
            t.start()
    except KeyboardInterrupt:
        print("\n正在关闭局域网主机服务...")
    finally:
        srv.close()


if __name__ == "__main__":
    main()
