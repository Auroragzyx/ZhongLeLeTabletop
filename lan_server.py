#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
《众乐乐桌游》纯标准库零依赖局域网联机主机服务 (LAN Host & WebSocket Relay + Static HTTP)
许可说明：100% 原生 Python 标准库实现，零第三方收费依赖，可自由免费商用与打包分发。
默认端口：7777 (同时支持 HTTP 网页直连 http://<局域网IP>:7777 与 WebSocket ws://<局域网IP>:7777/ws)
"""

import base64
import datetime
import hashlib
import json
import mimetypes
import os
import re
import socket
import struct
import sys
import threading
import time
import urllib.parse

WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
ASSETS_DIR = os.path.join(ROOT_DIR, "assets")
MAPS_DIR = os.path.join(ROOT_DIR, "maps")
SAVED_MAPS_DIR = os.path.join(ROOT_DIR, "SavedMaps")
SAVED_GAMES_DIR = os.path.join(ROOT_DIR, "SavedGames")
ACTIVE_MAP_PATH = os.path.join(SAVED_MAPS_DIR, "active_map.json")

MAX_WS_MESSAGE_BYTES = 32 * 1024 * 1024
MAX_API_BODY_BYTES = 32 * 1024 * 1024
STREAM_CHUNK_BYTES = 65536

SAVE_KEY_RE = re.compile(r"^[a-zA-Z0-9_-]{1,40}\Z")
MAP_SLOT_KEY_RE = re.compile(r"^[a-zA-Z0-9_-]{1,48}\Z")

_map_file_lock = threading.Lock()
_save_file_lock = threading.Lock()

# 补全常见 3D / 字体 / 现代媒体 MIME 类型
mimetypes.add_type("model/gltf-binary", ".glb")
mimetypes.add_type("model/gltf+json", ".gltf")
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("video/mp4", ".mp4")
mimetypes.add_type("video/webm", ".webm")

HTTP_REASONS = {
    200: "OK",
    206: "Partial Content",
    400: "Bad Request",
    403: "Forbidden",
    404: "Not Found",
    405: "Method Not Allowed",
    413: "Payload Too Large",
    416: "Range Not Satisfiable",
    500: "Internal Server Error",
}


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
        try:
            s.connect(("8.8.8.8", 80))
            ip = s.getsockname()[0]
            if ip and not ip.startswith("127.") and ip not in ips:
                ips.insert(0, ip)
        finally:
            s.close()
    except Exception:
        pass
    if not ips:
        ips.append("127.0.0.1")
    return ips


def encode_ws_frame(opcode, payload_bytes):
    if payload_bytes is None:
        payload_bytes = b""
    length = len(payload_bytes)
    header = bytearray([0x80 | (opcode & 0x0F)])
    if length < 126:
        header.append(length)
    elif length < 65536:
        header.append(126)
        header.extend(struct.pack("!H", length))
    else:
        header.append(127)
        header.extend(struct.pack("!Q", length))
    return bytes(header) + payload_bytes


class LanRelayHub:
    def __init__(self, port=7777):
        self.port = port
        self.lock = threading.Lock()
        self.clients = {}       # conn -> {"peerId": str|None, "addr": str, "send_lock": Lock}
        self.peer_map = {}      # peerId -> conn
        self.rooms = {}         # roomCode -> roomDict

    def add_conn(self, conn, addr_str):
        send_lock = threading.Lock()
        with self.lock:
            self.clients[conn] = {
                "peerId": None,
                "addr": addr_str,
                "send_lock": send_lock,
            }
        return send_lock

    def get_send_lock(self, conn):
        with self.lock:
            info = self.clients.get(conn)
            return info.get("send_lock") if info else None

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
                    room = self.rooms[code]
                    room_host = room.get("hostPeerId") or room.get("host_peer_id")
                    if left_peer and room_host == left_peer:
                        closed_rooms.append(code)
                        del self.rooms[code]
        if left_peer:
            self.broadcast_json({"sys": "peer_left", "peerId": left_peer, "closedRooms": closed_rooms})

    def get_rooms_snapshot(self):
        with self.lock:
            return [dict(r) for r in self.rooms.values()]

    def send_ws_frame(self, conn, opcode, payload_bytes, send_lock=None):
        frame = encode_ws_frame(opcode, payload_bytes)
        lock = send_lock if send_lock is not None else self.get_send_lock(conn)
        try:
            if lock is not None:
                with lock:
                    conn.sendall(frame)
            else:
                conn.sendall(frame)
            return True
        except Exception:
            return False

    def send_ws_text(self, conn, text, send_lock=None):
        return self.send_ws_frame(conn, 0x1, text.encode("utf-8"), send_lock=send_lock)

    def broadcast_json(self, obj, exclude_conn=None):
        raw = json.dumps(obj, ensure_ascii=False)
        with self.lock:
            targets = [
                (c, info.get("send_lock"))
                for c, info in self.clients.items()
                if c is not exclude_conn
            ]
        for c, slock in targets:
            self.send_ws_text(c, raw, send_lock=slock)

    def send_to_peer(self, target_peer_id, obj):
        raw = json.dumps(obj, ensure_ascii=False)
        with self.lock:
            conn = self.peer_map.get(target_peer_id)
            slock = self.clients.get(conn, {}).get("send_lock") if conn else None
        if conn:
            return self.send_ws_text(conn, raw, send_lock=slock)
        return False

    def handle_ws_message(self, conn, text):
        try:
            msg = json.loads(text)
        except Exception:
            return
        if not isinstance(msg, dict):
            return
        sys_cmd = msg.get("sys")
        if sys_cmd == "hello":
            peer_id = str(msg.get("peerId") or "").strip()
            if peer_id:
                self.register_peer(conn, peer_id)
            rooms_snapshot = self.get_rooms_snapshot()
            self.send_ws_text(conn, json.dumps({
                "sys": "welcome",
                "lanIps": get_lan_ips(),
                "port": self.port,
                "rooms": rooms_snapshot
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
                room_list = [dict(r) for r in self.rooms.values()]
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
                code = str(room["roomCode"])
                room_copy = dict(room)
                room_copy["_updatedAt"] = time.time()
                room_copy["lanIps"] = get_lan_ips()
                room_copy["lanPort"] = self.port
                announced = False
                with self.lock:
                    info = self.clients.get(conn)
                    sender_peer = info.get("peerId") if info else None
                    existing = self.rooms.get(code)
                    if existing is not None:
                        existing_host = existing.get("hostPeerId") or existing.get("host_peer_id")
                        if existing_host and sender_peer and existing_host != sender_peer:
                            return
                    if sender_peer:
                        room_copy["hostPeerId"] = sender_peer
                    self.rooms[code] = room_copy
                    announced = True
                if announced:
                    self.broadcast_json({"sys": "room_up", "room": room_copy})
            return

        if sys_cmd == "room_close":
            code = msg.get("roomCode")
            if code:
                closed = False
                with self.lock:
                    info = self.clients.get(conn)
                    sender_peer_id = info.get("peerId") if info else None
                    room = self.rooms.get(code)
                    if room is not None:
                        room_host = room.get("hostPeerId") or room.get("host_peer_id")
                        if sender_peer_id and room_host and sender_peer_id == room_host:
                            del self.rooms[code]
                            closed = True
                if closed:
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


def unmask_payload(payload, mask_key):
    length = len(payload)
    if length == 0:
        return b""
    key_rep = (mask_key * ((length + 3) // 4))[:length]
    unmasked_int = int.from_bytes(payload, "big") ^ int.from_bytes(key_rep, "big")
    return unmasked_int.to_bytes(length, "big")


def read_ws_frame(conn):
    head = recv_exact(conn, 2)
    if not head:
        return None, None, None
    b1, b2 = head[0], head[1]
    fin = (b1 & 0x80) != 0
    opcode = b1 & 0x0F
    masked = (b2 & 0x80) != 0
    length = b2 & 0x7F
    if length == 126:
        ext = recv_exact(conn, 2)
        if not ext:
            return None, None, None
        length = struct.unpack("!H", ext)[0]
    elif length == 127:
        ext = recv_exact(conn, 8)
        if not ext:
            return None, None, None
        length = struct.unpack("!Q", ext)[0]
    if length > MAX_WS_MESSAGE_BYTES:
        return None, None, None
    mask_key = recv_exact(conn, 4) if masked else None
    if masked and not mask_key:
        return None, None, None
    payload = recv_exact(conn, length) if length > 0 else b""
    if payload is None:
        return None, None, None
    if masked:
        payload = unmask_payload(payload, mask_key)
    return fin, opcode, payload


def is_path_under_root(target_path, root_dir=ROOT_DIR):
    try:
        root_real = os.path.normcase(os.path.realpath(root_dir))
        target_real = os.path.normcase(os.path.realpath(target_path))
        root_prefix = root_real if root_real.endswith(os.sep) else (root_real + os.sep)
        return target_real == root_real or target_real.startswith(root_prefix)
    except Exception:
        return False


def resolve_whitelisted_static_path(unescaped_path):
    """严格白名单静态文件路径解析，仅放行 /、/index.html、/favicon.ico、/assets/...、/maps/..."""
    if not unescaped_path or "\x00" in unescaped_path:
        return None
    norm_url = unescaped_path.replace("\\", "/")
    lower_url = norm_url.lower()

    if lower_url in ("/", "/index.html"):
        candidate = os.path.abspath(os.path.join(ROOT_DIR, "index.html"))
        if is_path_under_root(candidate, ROOT_DIR):
            return candidate
        return None

    if lower_url == "/favicon.ico":
        candidate = os.path.abspath(os.path.join(ROOT_DIR, "favicon.ico"))
        if is_path_under_root(candidate, ROOT_DIR):
            return candidate
        return None

    if lower_url.startswith("/assets/"):
        required_dir = ASSETS_DIR
    elif lower_url.startswith("/maps/"):
        required_dir = MAPS_DIR
    else:
        return None

    rel = norm_url.lstrip("/")
    if not rel:
        return None
    candidate = os.path.abspath(os.path.join(ROOT_DIR, os.path.normpath(rel)))
    if not is_path_under_root(candidate, ROOT_DIR):
        return None
    if not is_path_under_root(candidate, required_dir):
        return None
    # 拒绝直接命中白名单目录本身
    if os.path.normcase(os.path.realpath(candidate)) == os.path.normcase(os.path.realpath(required_dir)):
        return None
    return candidate


def get_allowed_origins(conn, port):
    hosts = {"127.0.0.1", "localhost"}
    try:
        local_ip = conn.getsockname()[0]
        if local_ip:
            hosts.add(local_ip)
    except Exception:
        pass
    for ip in get_lan_ips():
        if ip:
            hosts.add(ip)
    allowed = set()
    for h in hosts:
        allowed.add(f"http://{h}:{port}".lower())
        if port == 80:
            allowed.add(f"http://{h}".lower())
    return allowed


def is_allowed_origin(origin, allowed_origins):
    if not origin:
        return False
    return origin.strip().lower() in allowed_origins


def is_allowed_referer(referer, allowed_origins):
    if not referer:
        return False
    try:
        parsed = urllib.parse.urlparse(referer.strip())
        if parsed.scheme.lower() != "http" or not parsed.netloc:
            return False
        origin = f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"
        return origin in allowed_origins
    except Exception:
        return False


def is_csrf_write_allowed(method, headers, allowed_origins):
    if method not in ("POST", "DELETE", "PUT", "PATCH"):
        return True
    sfs = headers.get("sec-fetch-site", "").strip().lower()
    if sfs and sfs not in ("same-origin", "none"):
        return False
    origin = headers.get("origin", "").strip()
    if origin and not is_allowed_origin(origin, allowed_origins):
        return False
    referer = headers.get("referer", "").strip()
    if referer and not is_allowed_referer(referer, allowed_origins):
        return False
    if method == "POST":
        ctype = headers.get("content-type", "").lower()
        if "application/json" not in ctype:
            return False
    return True


def build_cors_headers(origin, allowed_origins, include_methods=False):
    if not is_allowed_origin(origin, allowed_origins):
        return ""
    hdr = f"Access-Control-Allow-Origin: {origin.strip()}\r\nVary: Origin\r\n"
    if include_methods:
        hdr += (
            "Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS\r\n"
            "Access-Control-Allow-Headers: Content-Type, X-ZLL-Client\r\n"
        )
    return hdr


def write_json_bytes_response(conn, code, body_bytes, cors_headers="", head_only=False):
    reason = HTTP_REASONS.get(code, "OK")
    hdr = (
        f"HTTP/1.1 {code} {reason}\r\n"
        "Content-Type: application/json; charset=utf-8\r\n"
        f"Content-Length: {len(body_bytes)}\r\n"
        "Cache-Control: no-store\r\n"
        f"{cors_headers}"
        "Connection: close\r\n\r\n"
    ).encode("utf-8")
    conn.sendall(hdr)
    if not head_only and body_bytes:
        conn.sendall(body_bytes)


def write_json_response(conn, code, obj_or_str, cors_headers="", head_only=False):
    if isinstance(obj_or_str, str):
        body_bytes = obj_or_str.encode("utf-8")
    else:
        body_bytes = json.dumps(obj_or_str, ensure_ascii=False).encode("utf-8")
    write_json_bytes_response(conn, code, body_bytes, cors_headers=cors_headers, head_only=head_only)


def write_simple_response(conn, code, text, cors_headers="", head_only=False):
    reason = HTTP_REASONS.get(code, "OK")
    body = text.encode("utf-8")
    hdr = (
        f"HTTP/1.1 {code} {reason}\r\n"
        "Content-Type: text/plain; charset=utf-8\r\n"
        f"Content-Length: {len(body)}\r\n"
        f"{cors_headers}"
        "Connection: close\r\n\r\n"
    ).encode("utf-8")
    conn.sendall(hdr)
    if not head_only and body:
        conn.sendall(body)


def read_http_body(conn, extra_body, content_length, expect_100_continue=False):
    if content_length <= 0:
        return b"", True
    if expect_100_continue and not extra_body:
        try:
            conn.sendall(b"HTTP/1.1 100 Continue\r\n\r\n")
        except Exception:
            return b"", False
    buf = bytearray()
    if extra_body:
        buf.extend(extra_body[:content_length])
    while len(buf) < content_length:
        remaining = content_length - len(buf)
        chunk = conn.recv(min(STREAM_CHUNK_BYTES, remaining))
        if not chunk:
            break
        buf.extend(chunk)
    return bytes(buf), (len(buf) == content_length)


def validate_json_container_bytes(raw_body):
    if raw_body.startswith(b"\xef\xbb\xbf"):
        clean = raw_body[3:]
    else:
        clean = raw_body
    try:
        text = clean.decode("utf-8")
    except UnicodeDecodeError:
        return None, "invalid_utf8"
    try:
        parsed = json.loads(text)
    except Exception:
        return None, "invalid_json"
    if not isinstance(parsed, (dict, list)):
        return None, "invalid_json"
    return clean, None


def atomic_write_bytes(target_path, parent_dir, data_bytes, file_lock):
    tmp_path = f"{target_path}.tmp.{threading.get_ident()}"
    try:
        with file_lock:
            os.makedirs(parent_dir, exist_ok=True)
            with open(tmp_path, "wb") as f:
                f.write(data_bytes)
                f.flush()
                os.fsync(f.fileno())
            try:
                os.replace(tmp_path, target_path)
            except PermissionError:
                time.sleep(0.05)
                os.replace(tmp_path, target_path)
    except Exception:
        try:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        except Exception:
            pass
        raise


def handle_game_save_api(conn, method, raw_key, extra_body, content_length, expect_100, cors_headers):
    head_only = (method == "HEAD")
    if not raw_key or not SAVE_KEY_RE.match(raw_key):
        write_json_response(conn, 400, {"ok": False, "error": "invalid_key"}, cors_headers, head_only)
        return

    save_path = os.path.abspath(os.path.join(SAVED_GAMES_DIR, raw_key + ".json"))
    if not is_path_under_root(save_path, ROOT_DIR) or not is_path_under_root(save_path, SAVED_GAMES_DIR):
        write_json_response(conn, 400, {"ok": False, "error": "invalid_key"}, cors_headers, head_only)
        return

    if method in ("GET", "HEAD"):
        try:
            data = None
            with _save_file_lock:
                if os.path.isfile(save_path):
                    with open(save_path, "rb") as f:
                        data = f.read()
            if not data:
                write_json_response(conn, 200, {"exists": False, "data": None}, cors_headers, head_only)
                return
            write_json_bytes_response(conn, 200, data, cors_headers, head_only)
        except Exception:
            write_json_response(conn, 500, {"ok": False, "error": "read_failed"}, cors_headers, head_only)
        return

    if method == "POST":
        if content_length <= 0:
            write_json_response(conn, 400, {"ok": False, "error": "empty_body"}, cors_headers)
            return
        if content_length > MAX_API_BODY_BYTES:
            write_json_response(conn, 413, {"ok": False, "error": "payload_too_large", "maxBytes": MAX_API_BODY_BYTES}, cors_headers)
            return
        raw_body, complete = read_http_body(conn, extra_body, content_length, expect_100)
        if not complete or not raw_body:
            write_json_response(conn, 400, {"ok": False, "error": "incomplete_body"}, cors_headers)
            return
        clean_bytes, err = validate_json_container_bytes(raw_body)
        if err:
            write_json_response(conn, 400, {"ok": False, "error": err}, cors_headers)
            return
        try:
            atomic_write_bytes(save_path, SAVED_GAMES_DIR, clean_bytes, _save_file_lock)
            write_json_response(conn, 200, {"ok": True, "bytes": len(clean_bytes)}, cors_headers)
        except Exception:
            write_json_response(conn, 500, {"ok": False, "error": "write_failed"}, cors_headers)
        return

    if method == "DELETE":
        try:
            with _save_file_lock:
                if os.path.isfile(save_path):
                    os.remove(save_path)
            write_json_response(conn, 200, {"ok": True}, cors_headers)
        except Exception:
            write_json_response(conn, 500, {"ok": False, "error": "delete_failed"}, cors_headers)
        return

    write_simple_response(conn, 405, "Method Not Allowed", cors_headers)


def handle_active_map_api(conn, method, extra_body, content_length, expect_100, cors_headers):
    head_only = (method == "HEAD")
    if method in ("GET", "HEAD"):
        try:
            data = None
            with _map_file_lock:
                if os.path.isfile(ACTIVE_MAP_PATH):
                    with open(ACTIVE_MAP_PATH, "rb") as f:
                        data = f.read()
            if not data:
                write_json_response(conn, 200, {"exists": False, "project": None}, cors_headers, head_only)
                return
            write_json_bytes_response(conn, 200, data, cors_headers, head_only)
        except Exception:
            write_json_response(conn, 500, {"ok": False, "error": "read_failed"}, cors_headers, head_only)
        return

    if method == "POST":
        if content_length <= 0:
            write_json_response(conn, 400, {"ok": False, "error": "empty_body"}, cors_headers)
            return
        if content_length > MAX_API_BODY_BYTES:
            write_json_response(conn, 413, {"ok": False, "error": "payload_too_large", "maxBytes": MAX_API_BODY_BYTES}, cors_headers)
            return
        raw_body, complete = read_http_body(conn, extra_body, content_length, expect_100)
        if not complete or not raw_body:
            write_json_response(conn, 400, {"ok": False, "error": "incomplete_body"}, cors_headers)
            return
        clean_bytes, err = validate_json_container_bytes(raw_body)
        if err:
            write_json_response(conn, 400, {"ok": False, "error": err}, cors_headers)
            return
        try:
            atomic_write_bytes(ACTIVE_MAP_PATH, SAVED_MAPS_DIR, clean_bytes, _map_file_lock)
            write_json_response(conn, 200, {"ok": True, "bytes": len(clean_bytes)}, cors_headers)
        except Exception:
            write_json_response(conn, 500, {"ok": False, "error": "write_failed"}, cors_headers)
        return

    write_simple_response(conn, 405, "Method Not Allowed", cors_headers)


def handle_map_list_api(conn, method, cors_headers):
    head_only = (method == "HEAD")
    if method not in ("GET", "HEAD"):
        write_simple_response(conn, 405, "Method Not Allowed", cors_headers)
        return
    try:
        items = []
        with _map_file_lock:
            if os.path.isdir(SAVED_MAPS_DIR):
                for fname in os.listdir(SAVED_MAPS_DIR):
                    low = fname.lower()
                    if len(fname) <= 10 or not low.startswith("slot_") or not low.endswith(".json"):
                        continue
                    key = fname[5:-5]
                    if not MAP_SLOT_KEY_RE.match(key):
                        continue
                    full_path = os.path.abspath(os.path.join(SAVED_MAPS_DIR, fname))
                    if not is_path_under_root(full_path, ROOT_DIR) or not is_path_under_root(full_path, SAVED_MAPS_DIR):
                        continue
                    if not os.path.isfile(full_path):
                        continue
                    try:
                        st = os.stat(full_path)
                        dt_str = datetime.datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M:%S")
                        items.append((st.st_mtime, key, st.st_size, dt_str))
                    except Exception:
                        pass
        items.sort(key=lambda x: (-x[0], x[1]))
        maps_payload = [
            {"key": k, "bytes": sz, "updatedAt": dt}
            for _, k, sz, dt in items
        ]
        write_json_response(conn, 200, {"ok": True, "maps": maps_payload}, cors_headers, head_only)
    except Exception:
        write_json_response(conn, 500, {"ok": False, "error": "list_failed"}, cors_headers, head_only)


def handle_map_slot_api(conn, method, raw_key, extra_body, content_length, expect_100, cors_headers):
    head_only = (method == "HEAD")
    if not raw_key or not MAP_SLOT_KEY_RE.match(raw_key):
        write_json_response(conn, 400, {"ok": False, "error": "invalid_key"}, cors_headers, head_only)
        return

    slot_path = os.path.abspath(os.path.join(SAVED_MAPS_DIR, "slot_" + raw_key + ".json"))
    if not is_path_under_root(slot_path, ROOT_DIR) or not is_path_under_root(slot_path, SAVED_MAPS_DIR):
        write_json_response(conn, 400, {"ok": False, "error": "invalid_key"}, cors_headers, head_only)
        return

    if method in ("GET", "HEAD"):
        try:
            data = None
            with _map_file_lock:
                if os.path.isfile(slot_path):
                    with open(slot_path, "rb") as f:
                        data = f.read()
            if not data:
                write_json_response(conn, 200, {"exists": False, "project": None}, cors_headers, head_only)
                return
            write_json_bytes_response(conn, 200, data, cors_headers, head_only)
        except Exception:
            write_json_response(conn, 500, {"ok": False, "error": "read_failed"}, cors_headers, head_only)
        return

    if method == "POST":
        if content_length <= 0:
            write_json_response(conn, 400, {"ok": False, "error": "empty_body"}, cors_headers)
            return
        if content_length > MAX_API_BODY_BYTES:
            write_json_response(conn, 413, {"ok": False, "error": "payload_too_large", "maxBytes": MAX_API_BODY_BYTES}, cors_headers)
            return
        raw_body, complete = read_http_body(conn, extra_body, content_length, expect_100)
        if not complete or not raw_body:
            write_json_response(conn, 400, {"ok": False, "error": "incomplete_body"}, cors_headers)
            return
        clean_bytes, err = validate_json_container_bytes(raw_body)
        if err:
            write_json_response(conn, 400, {"ok": False, "error": err}, cors_headers)
            return
        try:
            atomic_write_bytes(slot_path, SAVED_MAPS_DIR, clean_bytes, _map_file_lock)
            write_json_response(conn, 200, {"ok": True, "key": raw_key, "bytes": len(clean_bytes)}, cors_headers)
        except Exception:
            write_json_response(conn, 500, {"ok": False, "error": "write_failed"}, cors_headers)
        return

    if method == "DELETE":
        try:
            with _map_file_lock:
                if os.path.isfile(slot_path):
                    os.remove(slot_path)
            write_json_response(conn, 200, {"ok": True}, cors_headers)
        except Exception:
            write_json_response(conn, 500, {"ok": False, "error": "delete_failed"}, cors_headers)
        return

    write_simple_response(conn, 405, "Method Not Allowed", cors_headers)


def parse_byte_range(range_header, total_len):
    """解析单个 HTTP Range 字节范围，返回 (start, end) 或 None（无法满足时）"""
    if not range_header or not range_header.lower().startswith("bytes=") or total_len <= 0:
        return None
    spec = range_header[6:].split(",", 1)[0].strip()
    if "-" not in spec:
        return None
    start_s, end_s = spec.split("-", 1)
    start_s = start_s.strip()
    end_s = end_s.strip()
    try:
        if start_s == "":
            suffix = int(end_s)
            if suffix <= 0:
                return None
            start = max(0, total_len - suffix)
            end = total_len - 1
        else:
            start = int(start_s)
            end = int(end_s) if end_s != "" else (total_len - 1)
    except ValueError:
        return None
    if start < 0 or start >= total_len:
        return None
    if end >= total_len:
        end = total_len - 1
    if start > end:
        return None
    return start, end


def serve_http_request(conn, method, raw_path, headers, extra_body, hub):
    method = method.upper()
    parsed = urllib.parse.urlparse(raw_path)
    path_only = parsed.path or "/"
    origin = headers.get("origin", "")
    allowed_origins = get_allowed_origins(conn, hub.port)

    try:
        content_length = int(headers.get("content-length", "0").strip() or "0")
        if content_length < 0:
            content_length = 0
    except ValueError:
        content_length = 0
    expect_100 = "100-continue" in headers.get("expect", "").lower()

    if method == "OPTIONS":
        if origin and not is_allowed_origin(origin, allowed_origins):
            write_json_response(conn, 403, {"ok": False, "error": "forbidden_origin"})
            return
        cors_hdr = build_cors_headers(origin, allowed_origins, include_methods=True)
        write_json_response(conn, 200, {"ok": True}, cors_hdr)
        return

    path_lower = path_only.lower()

    if path_lower == "/api/lan-info":
        if method not in ("GET", "HEAD"):
            write_simple_response(conn, 405, "Method Not Allowed")
            return
        rooms_snapshot = hub.get_rooms_snapshot()
        body = json.dumps({
            "ok": True,
            "ips": get_lan_ips(),
            "port": hub.port,
            "rooms": rooms_snapshot
        }, ensure_ascii=False).encode("utf-8")
        write_json_bytes_response(
            conn, 200, body,
            cors_headers="Access-Control-Allow-Origin: *\r\n",
            head_only=(method == "HEAD")
        )
        return

    if path_lower.startswith("/api/"):
        if not is_csrf_write_allowed(method, headers, allowed_origins):
            write_json_response(conn, 403, {"ok": False, "error": "forbidden_origin"})
            return
        cors_hdr = build_cors_headers(origin, allowed_origins, include_methods=True)

        if path_lower == "/api/maps/active":
            handle_active_map_api(conn, method, extra_body, content_length, expect_100, cors_hdr)
            return
        if path_lower == "/api/maps/list":
            handle_map_list_api(conn, method, cors_hdr)
            return
        if path_lower.startswith("/api/maps/slot/") or path_lower == "/api/maps/slot":
            raw_key = urllib.parse.unquote(path_only[15:]) if len(path_only) > 15 else ""
            handle_map_slot_api(conn, method, raw_key, extra_body, content_length, expect_100, cors_hdr)
            return
        if path_lower.startswith("/api/saves/") or path_lower == "/api/saves":
            raw_key = urllib.parse.unquote(path_only[11:]) if len(path_only) > 11 else ""
            handle_game_save_api(conn, method, raw_key, extra_body, content_length, expect_100, cors_hdr)
            return

        write_json_response(conn, 404, {"ok": False, "error": "not_found"}, cors_hdr, head_only=(method == "HEAD"))
        return

    if method not in ("GET", "HEAD"):
        write_simple_response(conn, 405, "Method Not Allowed")
        return

    unescaped_path = urllib.parse.unquote(path_only)
    full_path = resolve_whitelisted_static_path(unescaped_path)
    if full_path is None:
        write_simple_response(conn, 403, "403 Forbidden", head_only=(method == "HEAD"))
        return

    if not os.path.isfile(full_path):
        write_simple_response(conn, 404, "404 Not Found", head_only=(method == "HEAD"))
        return

    ctype, _ = mimetypes.guess_type(full_path)
    if not ctype:
        ctype = "application/octet-stream"
    if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
        ctype += "; charset=utf-8"

    ext = os.path.splitext(full_path)[1].lower()
    cache_ctrl = "no-cache" if ext in (".html", ".htm", ".js", ".css", ".json") else "public, max-age=86400"
    total_len = os.path.getsize(full_path)
    range_header = headers.get("range", "").strip()

    if range_header and range_header.lower().startswith("bytes="):
        byte_range = parse_byte_range(range_header, total_len)
        if byte_range is None:
            hdr416 = (
                "HTTP/1.1 416 Range Not Satisfiable\r\n"
                f"Content-Range: bytes */{total_len}\r\n"
                "Content-Length: 0\r\n"
                "Connection: close\r\n\r\n"
            ).encode("utf-8")
            conn.sendall(hdr416)
            return
        start, end = byte_range
        part_len = end - start + 1
        hdr206 = (
            "HTTP/1.1 206 Partial Content\r\n"
            f"Content-Type: {ctype}\r\n"
            "Accept-Ranges: bytes\r\n"
            f"Content-Range: bytes {start}-{end}/{total_len}\r\n"
            f"Content-Length: {part_len}\r\n"
            f"Cache-Control: {cache_ctrl}\r\n"
            "Connection: close\r\n\r\n"
        ).encode("utf-8")
        conn.sendall(hdr206)
        if method == "GET":
            with open(full_path, "rb") as f:
                f.seek(start)
                rem = part_len
                while rem > 0:
                    chunk = f.read(min(STREAM_CHUNK_BYTES, rem))
                    if not chunk:
                        break
                    conn.sendall(chunk)
                    rem -= len(chunk)
        return

    header = (
        "HTTP/1.1 200 OK\r\n"
        f"Content-Type: {ctype}\r\n"
        "Accept-Ranges: bytes\r\n"
        f"Cache-Control: {cache_ctrl}\r\n"
        f"Content-Length: {total_len}\r\n"
        "Connection: close\r\n\r\n"
    ).encode("utf-8")
    conn.sendall(header)
    if method == "GET":
        with open(full_path, "rb") as f:
            while True:
                chunk = f.read(STREAM_CHUNK_BYTES)
                if not chunk:
                    break
                conn.sendall(chunk)


def handle_client_socket(conn, addr, hub):
    conn.settimeout(20.0)
    try:
        raw_req = b""
        while b"\r\n\r\n" not in raw_req and len(raw_req) < 65536:
            chunk = conn.recv(4096)
            if not chunk:
                return
            raw_req += chunk
        if b"\r\n\r\n" not in raw_req:
            return
        head_bytes, extra_body = raw_req.split(b"\r\n\r\n", 1)
        lines = head_bytes.decode("utf-8", errors="ignore").split("\r\n")
        if not lines:
            return
        parts = lines[0].split(" ")
        if len(parts) < 2:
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
            send_lock = hub.add_conn(conn, f"{addr[0]}:{addr[1]}")

            frag_opcode = None
            frag_buf = bytearray()
            while True:
                fin, opcode, payload = read_ws_frame(conn)
                if opcode is None:
                    break
                # RFC6455 控制帧可穿插在分片消息中，必须优先处理且不破坏 frag_buf
                if opcode == 0x8:  # Close
                    hub.send_ws_frame(conn, 0x8, b"", send_lock=send_lock)
                    break
                elif opcode == 0x9:  # Ping -> Pong（支持任意长度编码且持 send_lock 发送）
                    hub.send_ws_frame(conn, 0xA, payload, send_lock=send_lock)
                    continue
                elif opcode == 0xA:  # Pong
                    continue

                if opcode in (0x1, 0x2):
                    if fin:
                        frag_opcode = None
                        frag_buf.clear()
                        if len(payload) > MAX_WS_MESSAGE_BYTES:
                            break
                        if opcode == 0x1:
                            text = payload.decode("utf-8", errors="ignore")
                            hub.handle_ws_message(conn, text)
                    else:
                        if len(payload) > MAX_WS_MESSAGE_BYTES:
                            break
                        frag_opcode = opcode
                        frag_buf = bytearray(payload)
                elif opcode == 0x0:  # Continuation frame
                    if frag_opcode is None:
                        break
                    if len(frag_buf) + len(payload) > MAX_WS_MESSAGE_BYTES:
                        frag_buf.clear()
                        frag_opcode = None
                        break
                    frag_buf.extend(payload)
                    if fin:
                        assembled_opcode = frag_opcode
                        assembled_bytes = bytes(frag_buf)
                        frag_buf.clear()
                        frag_opcode = None
                        if assembled_opcode == 0x1:
                            text = assembled_bytes.decode("utf-8", errors="ignore")
                            hub.handle_ws_message(conn, text)
            hub.remove_conn(conn)
        else:
            serve_http_request(conn, method, raw_path, headers, extra_body, hub)
    except Exception:
        hub.remove_conn(conn)
    finally:
        try:
            conn.shutdown(socket.SHUT_WR)
        except Exception:
            pass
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
