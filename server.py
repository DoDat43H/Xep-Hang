#!/usr/bin/env python3
"""
Web Server + API + Bộ lập lịch tự động 12:00 trưa (GMT+7 / Việt Nam)
cho Bảng Xếp Hạng Lớp 10 & Lớp 43 — TC Nông Lâm Nghiệp Bình Dương.
"""

from __future__ import annotations

import csv
import datetime as dt
import io
import json
import mimetypes
import os
import re
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import scraper

BASE_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = BASE_DIR / "public"
DATA_DIR = BASE_DIR / "data"
HISTORY_DIR = DATA_DIR / "history"
LATEST_PATH = DATA_DIR / "latest.json"

VN_TZ = dt.timezone(dt.timedelta(hours=7))
_refresh_lock = threading.Lock()
_refresh_active = False

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("application/manifest+json", ".json")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("image/png", ".png")
mimetypes.add_type("text/css", ".css")


def start_background_scrape(reason: str = "manual") -> bool:
    global _refresh_active
    with _refresh_lock:
        if _refresh_active:
            return False
        _refresh_active = True

    def _worker() -> None:
        global _refresh_active
        try:
            print(f"[{scraper.now_vn().strftime('%Y-%m-%d %H:%M:%S GMT+7')}] Bắt đầu cập nhật ({reason})...", flush=True)
            data = scraper.run_scrape(max_workers=8)
            print(
                f"[{scraper.now_vn().strftime('%Y-%m-%d %H:%M:%S GMT+7')}] Hoàn tất ({reason}): "
                f"{data['stats']['matched_k43']} K43, {data['stats']['other_cohort']} khóa khác, "
                f"{data['duration_seconds']}s",
                flush=True,
            )
        except Exception as exc:
            print(f"[{scraper.now_vn().strftime('%Y-%m-%d %H:%M:%S GMT+7')}] LỖI cập nhật ({reason}): {exc}", flush=True)
            scraper._set_progress(running=False, message=f"Lỗi cập nhật: {exc}")
        finally:
            with _refresh_lock:
                _refresh_active = False

    t = threading.Thread(target=_worker, name=f"scrape-{reason}", daemon=True)
    t.start()
    return True


def daily_noon_scheduler() -> None:
    """Chạy nền vĩnh viễn: tự động kích hoạt cập nhật đúng 12:00:00 trưa mỗi ngày (GMT+7)."""
    while True:
        now = scraper.now_vn()
        target = scraper.next_noon_vn(now)
        wait_seconds = max(1.0, (target - now).total_seconds())
        print(
            f"[Scheduler] Lần cập nhật tự động kế tiếp: {target.strftime('%H:%M:%S %d/%m/%Y (GMT+7)')} "
            f"(còn {int(wait_seconds)} giây)",
            flush=True,
        )
        # Sleep in short chunks to stay accurate across system wakes
        while True:
            rem = (target - scraper.now_vn()).total_seconds()
            if rem <= 0:
                break
            time.sleep(min(rem, 30.0))
        start_background_scrape(reason="daily-12h-vn")
        time.sleep(5)


def build_csv_bytes() -> bytes:
    if not LATEST_PATH.exists():
        return b""
    data = json.loads(LATEST_PATH.read_text(encoding="utf-8"))
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "Hạng toàn DS",
        "Hạng lớp 10",
        "Hạng lớp 43",
        "Mã SV",
        "Họ và tên",
        "Ngày sinh",
        "Nơi sinh",
        "Giới tính",
        "Lớp 10",
        "Lớp 43/Khác",
        "Khóa học",
        "Ngành",
        "Khoa",
        "TB Tổng hợp",
        "TBKT",
        "TKM",
        "Số môn có TKM",
        "Tổng số môn",
        "Xếp loại",
        "Trạng thái",
    ])
    for s in data.get("students", []):
        writer.writerow([
            s.get("rank_all_combined") or "",
            s.get("rank_c10_combined") or "",
            s.get("rank_c43_combined") or "",
            s.get("student_code") or "",
            s.get("name") or "",
            s.get("birth_date") or "",
            s.get("birth_place") or "",
            s.get("gender") or "",
            s.get("class10") or "",
            s.get("class43") or "",
            s.get("cohort") or "",
            s.get("major") or "",
            s.get("faculty") or "",
            "" if s.get("gpa_combined") is None else f"{s['gpa_combined']:.2f}",
            "" if s.get("gpa_tbkt") is None else f"{s['gpa_tbkt']:.2f}",
            "" if s.get("gpa_tkm") is None else f"{s['gpa_tkm']:.2f}",
            s.get("graded_tkm") or 0,
            s.get("total_subjects") or 0,
            s.get("tier") or "",
            "K43" if s.get("status") == "ok" else s.get("status"),
        ])
    # UTF-8 BOM so Microsoft Excel displays Vietnamese diacritics perfectly
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


class AppHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args) -> None:
        # Quiet routine static asset logs; keep API/error visibility
        if len(args) >= 1 and "/api/status" in str(args[0]):
            return
        print(f"[HTTP] {self.address_string()} - {format % args}", flush=True)

    def _send_json(self, obj: object, status: int = 200) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_bytes(self, body: bytes, content_type: str, cache: str = "no-cache", extra_headers: dict[str, str] | None = None) -> None:
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/healthz":
            return self._send_json({"ok": True, "now_vn": scraper.now_vn().isoformat()})

        if path == "/api/data":
            if not LATEST_PATH.exists():
                return self._send_json({"error": "Chưa có dữ liệu. Vui lòng nhấn Cập nhật ngay."}, status=404)
            raw = LATEST_PATH.read_bytes()
            return self._send_bytes(raw, "application/json; charset=utf-8", cache="no-store")

        if path == "/api/status":
            prog = scraper.get_progress()
            nxt = scraper.next_noon_vn()
            return self._send_json({
                **prog,
                "now_vn": scraper.now_vn().isoformat(),
                "next_update_at": nxt.isoformat(),
                "next_update_display": nxt.strftime("%H:%M %d/%m/%Y (GMT+7)"),
                "schedule": "12:00 trưa mỗi ngày (Asia/Ho_Chi_Minh, GMT+7)",
            })

        if path == "/api/history":
            dates = sorted(p.stem for p in HISTORY_DIR.glob("*.json")) if HISTORY_DIR.exists() else []
            return self._send_json({"dates": dates})

        m_hist = re.fullmatch(r"/api/history/(\d{4}-\d{2}-\d{2})", path)
        if m_hist:
            fp = HISTORY_DIR / f"{m_hist.group(1)}.json"
            if not fp.exists():
                return self._send_json({"error": "Không tìm thấy snapshot ngày này."}, status=404)
            return self._send_bytes(fp.read_bytes(), "application/json; charset=utf-8", cache="public, max-age=300")

        if path == "/api/export.csv":
            csv_bytes = build_csv_bytes()
            fname = f"xep-hang-lop10-lop43-{scraper.now_vn().strftime('%Y-%m-%d')}.csv"
            return self._send_bytes(
                csv_bytes,
                "text/csv; charset=utf-8",
                cache="no-store",
                extra_headers={"Content-Disposition": f'attachment; filename="{fname}"'},
            )

        # Static files from public/
        rel = "index.html" if path == "/" else path.lstrip("/")
        target = (PUBLIC_DIR / rel).resolve()
        if not str(target).startswith(str(PUBLIC_DIR.resolve())) or not target.is_file():
            # SPA fallback to index.html for unknown page routes
            target = PUBLIC_DIR / "index.html"
            if not target.is_file():
                self.send_error(HTTPStatus.NOT_FOUND, "Not found")
                return

        mime, _ = mimetypes.guess_type(str(target))
        content_type = mime or "application/octet-stream"
        if content_type.startswith("text/") or content_type in ("application/javascript", "application/json", "application/manifest+json"):
            content_type += "; charset=utf-8"
        cache = "no-store" if target.name in ("sw.js", "index.html") else "public, max-age=3600"
        return self._send_bytes(target.read_bytes(), content_type, cache=cache)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/refresh":
            started = start_background_scrape(reason="manual-api")
            if not started:
                return self._send_json({"ok": False, "message": "Đang có tiến trình cập nhật chạy sẵn."}, status=409)
            return self._send_json({"ok": True, "message": "Đã bắt đầu đồng bộ điểm từ cổng đào tạo."}, status=202)
        self.send_error(HTTPStatus.NOT_FOUND, "Not found")


def main() -> None:
    port = int(os.environ.get("PORT", "8080"))
    host = os.environ.get("HOST", "0.0.0.0")

    # If no data yet, scrape immediately on startup in background
    if not LATEST_PATH.exists():
        print("[Startup] Chưa có data/latest.json — khởi chạy đồng bộ lần đầu...", flush=True)
        start_background_scrape(reason="startup")

    sched_thread = threading.Thread(target=daily_noon_scheduler, name="daily-12h-scheduler", daemon=True)
    sched_thread.start()

    server = ThreadingHTTPServer((host, port), AppHandler)
    print(f"🚀 Server đang chạy tại http://{host}:{port}", flush=True)
    print(f"🕛 Tự động cập nhật điểm mỗi 12:00 trưa (GMT+7 / Việt Nam)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nĐang dừng server...")
        server.server_close()


if __name__ == "__main__":
    main()
