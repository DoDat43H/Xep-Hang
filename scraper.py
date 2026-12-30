#!/usr/bin/env python3
"""
Trình thu thập và tính xếp hạng điểm sinh viên từ Cổng thông tin
Trường Trung cấp Nông Lâm Nghiệp Bình Dương:
https://nln.phanmemdaotao.edu.vn/Pages/Sims/SubjectMarkOfStudent.aspx?tid=8

Thu thập thông tin hồ sơ học sinh (họ tên, ngày sinh, nơi sinh, giới tính, mã SV, lớp, ngành, khoa, khóa học) và điểm số.
"""

from __future__ import annotations

import concurrent.futures
import datetime as dt
import html as htmllib
import http.cookiejar
import json
import os
import re
import sys
import threading
import time
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

PORTAL_URL = "https://nln.phanmemdaotao.edu.vn/Pages/Sims/SubjectMarkOfStudent.aspx?tid=8"
VN_TZ = dt.timezone(dt.timedelta(hours=7))
BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
HISTORY_DIR = DATA_DIR / "history"
PUBLIC_DATA_DIR = BASE_DIR / "public" / "data"
PUBLIC_HISTORY_DIR = PUBLIC_DATA_DIR / "history"
ROSTER_PATH = DATA_DIR / "roster.json"
LATEST_PATH = DATA_DIR / "latest.json"
META_PATH = DATA_DIR / "meta.json"
CACHE_CODES_PATH = DATA_DIR / "student_codes_cache.json"

HEADERS_BASE = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
}

_lock = threading.Lock()
_progress = {"running": False, "done": 0, "total": 0, "matched": 0, "missing": 0, "started_at": None, "message": ""}


def get_progress() -> dict[str, Any]:
    with _lock:
        return dict(_progress)


def _set_progress(**kwargs: Any) -> None:
    with _lock:
        _progress.update(kwargs)


def now_vn() -> dt.datetime:
    return dt.datetime.now(VN_TZ)


def _clean_text(s: str) -> str:
    s = re.sub(r"<[^>]+>", " ", s)
    s = htmllib.unescape(s)
    return " ".join(s.replace("\xa0", " ").split())


def _to_float(s: str) -> float | None:
    s = (s or "").strip().replace(",", ".")
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _extract_hidden(page: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for key in ("__VIEWSTATE", "__VIEWSTATEGENERATOR", "__EVENTVALIDATION"):
        m = re.search(rf'name="{key}"[^>]*value="([^"]*)"', page)
        if m:
            out[key] = htmllib.unescape(m.group(1))
    return out


class PortalSession:
    """Lightweight ASP.NET WebForms session bound to one worker thread."""

    def __init__(self) -> None:
        self.cj = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cj))
        self.hidden: dict[str, str] = {}
        self.last_fetch = 0.0

    def _init_page(self) -> None:
        req = urllib.request.Request(PORTAL_URL, headers=HEADERS_BASE)
        page = self.opener.open(req, timeout=20).read().decode("utf-8", errors="replace")
        self.hidden = _extract_hidden(page)
        self.last_fetch = time.time()

    def search(self, query: str) -> str:
        last_err: Exception | None = None
        for attempt in range(3):
            try:
                if not self.hidden or time.time() - self.last_fetch > 180 or attempt > 0:
                    self._init_page()
                data = {
                    **self.hidden,
                    "__EVENTTARGET": "",
                    "__EVENTARGUMENT": "",
                    "ctl00$cphMain$SubjectMarkOfStudent1$SubjectMarkOfStudent1$txtStudentCode": query,
                    "ctl00$cphMain$SubjectMarkOfStudent1$SubjectMarkOfStudent1$btnSearch": "Tra cứu",
                }
                body = urllib.parse.urlencode(data).encode("utf-8")
                req = urllib.request.Request(
                    PORTAL_URL,
                    data=body,
                    headers={
                        **HEADERS_BASE,
                        "Referer": PORTAL_URL,
                        "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
                    },
                )
                res = self.opener.open(req, timeout=20).read().decode("utf-8", errors="replace")
                new_hidden = _extract_hidden(res)
                if new_hidden.get("__VIEWSTATE"):
                    self.hidden = new_hidden
                return res
            except Exception as exc:
                last_err = exc
                self.hidden = {}
                time.sleep(0.6 * (attempt + 1))
        raise RuntimeError(f"Lookup failed for '{query}': {last_err}")


def parse_student_html(page: str) -> tuple[dict[str, str] | None, list[dict[str, Any]], list[str]]:
    """Parse info table, subject rows, and ddlStudentID options (if ambiguous)."""
    ddl_options: list[str] = []
    m_ddl = re.search(
        r'<select[^>]*id="[^"]*ddlStudentID"[^>]*>(.*?)</select>', page, re.S | re.I
    )
    if m_ddl:
        for opt in re.finditer(r'<option[^>]*value="([^"]*)"', m_ddl.group(1), re.I):
            val = opt.group(1).strip()
            if val:
                ddl_options.append(val)

    m_info = re.search(r"<table[^>]*width=['\"]800px['\"][^>]*>(.*?)</table>", page, re.S | re.I)
    if not m_info:
        return None, [], ddl_options

    info_text = _clean_text(m_info.group(1))
    # Parse labeled cells from the 800px student info table (including Ngày sinh & Nơi sinh)
    def grab(label: str, next_labels: list[str]) -> str:
        nxt = "|".join(re.escape(x) for x in next_labels)
        m = re.search(rf"{re.escape(label)}\s*:\s*(.*?)(?=\s*(?:{nxt})\s*:|$)", info_text)
        return m.group(1).strip() if m else ""

    cell_map: dict[str, str] = {}
    for m_td in re.finditer(r"<td[^>]*>(.*?)</td>", m_info.group(1), re.S | re.I):
        td_txt = _clean_text(m_td.group(1))
        if ":" in td_txt:
            k, v = td_txt.split(":", 1)
            cell_map[k.strip()] = v.strip()

    all_labels = ["Họ tên", "Ngày sinh", "Ngành", "Mã SV", "Nơi sinh", "Khoa", "Lớp", "Giới tính", "Khóa học"]
    def get_field(label: str) -> str:
        val = cell_map.get(label, "").strip()
        return val if val else grab(label, all_labels)

    info = {
        "full_name": get_field("Họ tên"),
        "birth_date": get_field("Ngày sinh"),
        "major": get_field("Ngành"),
        "student_code": get_field("Mã SV").upper(),
        "birth_place": get_field("Nơi sinh"),
        "faculty": get_field("Khoa"),
        "class43": get_field("Lớp").upper(),
        "gender": get_field("Giới tính"),
        "cohort": get_field("Khóa học").upper(),
    }

    subjects: list[dict[str, Any]] = []
    m_content = re.search(r'class="Learning_Content"[^>]*>(.*?)</div>\s*</div>', page, re.S | re.I)
    table_html = m_content.group(1) if m_content else page
    m_tbl = re.search(r"<table>(.*?)</table>", table_html, re.S | re.I)
    if m_tbl:
        current_term = ""
        current_tbhk_portal: float | None = None
        current_xlhk_portal = ""
        for m_row in re.finditer(r"<tr[^>]*>(.*?)</tr>", m_tbl.group(1), re.S | re.I):
            row_html = m_row.group(1)
            if "Learning_Header" in m_row.group(0):
                continue
            if "Learning_GroupRow" in row_html:
                gtxt = _clean_text(row_html)
                m_term = re.search(r"Niên học\s*:\s*([^-]+-\d+)\s*-\s*Học kì\s*:\s*(\d+)", gtxt)
                current_term = f"{m_term.group(1).strip()} - HK{m_term.group(2)}" if m_term else gtxt
                m_tb = re.search(r"TBHK\s*:\s*([0-9.,]+)", gtxt)
                current_tbhk_portal = _to_float(m_tb.group(1)) if m_tb else None
                m_xl = re.search(r"XLHK\s*:\s*(.*)$", gtxt)
                current_xlhk_portal = m_xl.group(1).strip() if m_xl else ""
                continue

            cells = [_clean_text(c.group(1)) for c in re.finditer(r"<td[^>]*>(.*?)</td>", row_html, re.S | re.I)]
            if len(cells) < 25:
                continue
            subj_name = cells[1]
            if not subj_name:
                continue
            credits = _to_float(cells[2]) or 1.0
            kttx = [x for x in (_to_float(c) for c in cells[3:10]) if x is not None]
            ktdk = [x for x in (_to_float(c) for c in cells[10:17]) if x is not None]
            tbkt = _to_float(cells[17])
            exam_l1, exam_l2, exam_l3 = _to_float(cells[18]), _to_float(cells[19]), _to_float(cells[20])
            tkm_l1, tkm_l2, tkm_l3 = _to_float(cells[21]), _to_float(cells[22]), _to_float(cells[23])
            tkm_vals = [x for x in (tkm_l1, tkm_l2, tkm_l3) if x is not None]
            tkm_best = max(tkm_vals) if tkm_vals else None
            kq = cells[24].strip().upper()
            subjects.append({
                "term": current_term,
                "tbhk_portal": current_tbhk_portal,
                "xlhk_portal": current_xlhk_portal,
                "name": subj_name,
                "credits": credits,
                "kttx": kttx,
                "ktdk": ktdk,
                "tbkt": tbkt,
                "exam_l1": exam_l1,
                "exam_l2": exam_l2,
                "exam_l3": exam_l3,
                "tkm_l1": tkm_l1,
                "tkm_l2": tkm_l2,
                "tkm_l3": tkm_l3,
                "tkm_best": tkm_best,
                "effective_score": tkm_best if tkm_best is not None else tbkt,
                "score_source": "TKM" if tkm_best is not None else ("TBKT" if tbkt is not None else "NONE"),
                "result": kq,
            })

    return info, subjects, ddl_options


def classify_score(score: float | None) -> str:
    if score is None:
        return "Chưa có điểm"
    if score >= 9.0:
        return "Xuất sắc"
    if score >= 8.0:
        return "Giỏi"
    if score >= 7.0:
        return "Khá"
    if score >= 5.0:
        return "Trung bình"
    return "Yếu"


def compute_metrics(subjects: list[dict[str, Any]]) -> dict[str, Any]:
    # Prefer current academic year (2026-2027) subjects for fair cross-cohort ranking
    current_year_subjects = [s for s in subjects if "2026-2027" in (s.get("term") or "")]
    active_subjects = current_year_subjects if current_year_subjects else subjects

    # Combined: prefer TKM (final), fallback to TBKT (coursework average)
    comb_sum = 0.0
    comb_w = 0.0
    comb_cnt = 0

    tbkt_sum = 0.0
    tbkt_w = 0.0
    tbkt_cnt = 0

    tkm_sum = 0.0
    tkm_w = 0.0
    tkm_cnt = 0

    pass_cnt = 0
    fail_cnt = 0

    tbhk_portal = None
    xlhk_portal = ""

    for s in active_subjects:
        w = float(s.get("credits") or 1.0)
        if w <= 0:
            w = 1.0
        if s.get("tbhk_portal") is not None and tbhk_portal is None:
            tbhk_portal = s["tbhk_portal"]
            xlhk_portal = s.get("xlhk_portal") or ""
        tkm = s.get("tkm_best")
        tbkt = s.get("tbkt")
        eff = tkm if tkm is not None else tbkt
        if eff is not None:
            comb_sum += eff * w
            comb_w += w
            comb_cnt += 1
        if tbkt is not None:
            tbkt_sum += tbkt * w
            tbkt_w += w
            tbkt_cnt += 1
        if tkm is not None:
            tkm_sum += tkm * w
            tkm_w += w
            tkm_cnt += 1
        kq = (s.get("result") or "").upper()
        if kq == "ĐẠT":
            pass_cnt += 1
        elif "KHÔNG" in kq or kq in ("RỚT", "HỌC LẠI", "THI LẠI"):
            fail_cnt += 1

    gpa_combined = round(comb_sum / comb_w, 2) if comb_w > 0 else None
    gpa_tbkt = round(tbkt_sum / tbkt_w, 2) if tbkt_w > 0 else None
    gpa_tkm = round(tkm_sum / tkm_w, 2) if tkm_w > 0 else None

    return {
        "gpa_combined": gpa_combined,
        "gpa_tbkt": gpa_tbkt,
        "gpa_tkm": gpa_tkm,
        "tbhk_portal": tbhk_portal,
        "xlhk_portal": xlhk_portal,
        "tier": classify_score(gpa_combined),
        "tier_tbkt": classify_score(gpa_tbkt),
        "tier_tkm": classify_score(gpa_tkm),
        "total_subjects": len(subjects),
        "graded_combined": comb_cnt,
        "graded_tbkt": tbkt_cnt,
        "graded_tkm": tkm_cnt,
        "total_credits": round(comb_w, 1),
        "tkm_credits": round(tkm_w, 1),
        "tbkt_credits": round(tbkt_w, 1),
        "pass_count": pass_cnt,
        "fail_count": fail_cnt,
        "kttx_count": sum(len(s.get("kttx") or []) for s in subjects),
        "ktdk_count": sum(len(s.get("ktdk") or []) for s in subjects),
    }


def _is_k43(info: dict[str, str] | None) -> bool:
    if not info:
        return False
    return info.get("cohort", "").upper() == "K43" or info.get("class43", "").upper().startswith("43")


def _lookup_one(
    student: dict[str, str],
    cached_code: str | None,
    session_local: threading.local,
) -> dict[str, Any]:
    if not hasattr(session_local, "ps"):
        session_local.ps = PortalSession()
    ps: PortalSession = session_local.ps

    name = student["name"]
    class10 = student["class10"]

    try:
        # Fast path: use cached Mã SV if known
        if cached_code:
            page = ps.search(cached_code)
            info, subjects, _ = parse_student_html(page)
            if info and info.get("student_code") == cached_code.upper():
                st_flag = "ok" if _is_k43(info) else "other_cohort"
                return _build_record(class10, name, info, subjects, st_flag)

        # Lookup by full name
        page = ps.search(name)
        info, subjects, ddl_options = parse_student_html(page)

        if info and _is_k43(info):
            return _build_record(class10, name, info, subjects, "ok")

        # If multiple students matched, prefer CQ26* (K43) first, then newest CQ2x regular cohort
        if ddl_options:
            def _cand_key(c: str) -> tuple[int, int, str]:
                cu = c.upper()
                if cu.startswith("CQ26"):
                    return (0, -26, cu)
                m = re.match(r"CQ(\d{2})", cu)
                if m:
                    return (1, -int(m.group(1)), cu)
                return (2, 0, cu)

            ordered = sorted(
                [c for c in ddl_options if c != (info.get("student_code") if info else "")],
                key=_cand_key,
            )
            k43_hits = []
            other_candidates: list[tuple[dict[str, str], list[dict[str, Any]]]] = []
            if info:
                other_candidates.append((info, subjects))
            for code in ordered:
                sub_page = ps.search(code)
                sub_info, sub_subjects, _ = parse_student_html(sub_page)
                if sub_info:
                    if _is_k43(sub_info):
                        k43_hits.append((sub_info, sub_subjects))
                        if code.upper().startswith("CQ26"):
                            break
                    else:
                        other_candidates.append((sub_info, sub_subjects))
            if k43_hits:
                best_info, best_subjects = k43_hits[0]
                return _build_record(class10, name, best_info, best_subjects, "ok")
            if other_candidates:
                other_candidates.sort(key=lambda pair: _cand_key(pair[0].get("student_code", "")))
                best_info, best_subjects = other_candidates[0]
                return _build_record(class10, name, best_info, best_subjects, "other_cohort")

        # Fallback: single result from another cohort (e.g., K42)
        if info:
            return _build_record(class10, name, info, subjects, "other_cohort")

        return {
            "class10": class10,
            "name": name,
            "student_code": "",
            "class43": "",
            "major": "",
            "faculty": "",
            "cohort": "",
            "gender": "",
            "birth_date": "",
            "birth_place": "",
            "status": "not_found",
            "subjects": [],
            **compute_metrics([]),
        }
    except Exception as exc:
        return {
            "class10": class10,
            "name": name,
            "student_code": cached_code or "",
            "class43": "",
            "major": "",
            "faculty": "",
            "cohort": "",
            "gender": "",
            "birth_date": "",
            "birth_place": "",
            "status": "error",
            "error": str(exc),
            "subjects": [],
            **compute_metrics([]),
        }


def _build_record(
    class10: str,
    roster_name: str,
    info: dict[str, str],
    subjects: list[dict[str, Any]],
    status: str,
) -> dict[str, Any]:
    metrics = compute_metrics(subjects)
    return {
        "class10": class10,
        "name": info.get("full_name") or roster_name,
        "roster_name": roster_name,
        "student_code": info.get("student_code", ""),
        "class43": info.get("class43", ""),
        "major": info.get("major", ""),
        "faculty": info.get("faculty", ""),
        "cohort": info.get("cohort", ""),
        "gender": info.get("gender", ""),
        "birth_date": info.get("birth_date", ""),
        "birth_place": info.get("birth_place", ""),
        "status": status,
        "subjects": subjects,
        **metrics,
    }


def _assign_ranks(records: list[dict[str, Any]], metric: str, prefix: str) -> None:
    """Competition ranking (1, 2, 2, 4) across overall, class10, and class43."""
    def rank_group(group: list[dict[str, Any]], field: str) -> None:
        valid = [r for r in group if r.get(metric) is not None]
        # Tie-break by secondary score then graded count then code
        valid.sort(
            key=lambda r: (
                -(r.get(metric) or -1.0),
                -(r.get("gpa_tkm") or -1.0),
                -(r.get("gpa_tbkt") or -1.0),
                -(r.get("graded_combined") or 0),
                r.get("student_code") or r.get("name"),
            )
        )
        prev_score = None
        rank = 0
        for idx, r in enumerate(valid, 1):
            sc = r.get(metric)
            if sc != prev_score:
                rank = idx
                prev_score = sc
            r[field] = rank
        for r in group:
            if r.get(metric) is None:
                r[field] = None

    rank_group(records, f"rank_all_{prefix}")
    by_c10: dict[str, list[dict[str, Any]]] = defaultdict(list)
    by_c43: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in records:
        if r.get("class10"):
            by_c10[r["class10"]].append(r)
        if r.get("class43"):
            by_c43[r["class43"]].append(r)
    for grp in by_c10.values():
        rank_group(grp, f"rank_c10_{prefix}")
    for grp in by_c43.values():
        rank_group(grp, f"rank_c43_{prefix}")


def _build_class_summary(records: list[dict[str, Any]], key: str) -> list[dict[str, Any]]:
    groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in records:
        k = r.get(key) or ""
        if k:
            groups[k].append(r)
    out = []
    for cls_name, grp in groups.items():
        comb = [r["gpa_combined"] for r in grp if r.get("gpa_combined") is not None]
        tbkt = [r["gpa_tbkt"] for r in grp if r.get("gpa_tbkt") is not None]
        tkm = [r["gpa_tkm"] for r in grp if r.get("gpa_tkm") is not None]
        top_student = min(
            [r for r in grp if r.get("gpa_combined") is not None],
            key=lambda r: (-(r.get("gpa_combined") or 0), r.get("name")),
            default=None,
        )
        majors = Counter(r["major"] for r in grp if r.get("major"))
        out.append({
            "class_name": cls_name,
            "student_count": len(grp),
            "graded_count": len(comb),
            "avg_combined": round(sum(comb) / len(comb), 2) if comb else None,
            "avg_tbkt": round(sum(tbkt) / len(tbkt), 2) if tbkt else None,
            "avg_tkm": round(sum(tkm) / len(tkm), 2) if tkm else None,
            "max_combined": round(max(comb), 2) if comb else None,
            "min_combined": round(min(comb), 2) if comb else None,
            "excellent_count": sum(1 for v in comb if v >= 9.0),
            "good_count": sum(1 for v in comb if 8.0 <= v < 9.0),
            "fair_count": sum(1 for v in comb if 7.0 <= v < 8.0),
            "avg_tier_count": sum(1 for v in comb if 5.0 <= v < 7.0),
            "weak_count": sum(1 for v in comb if v < 5.0),
            "primary_major": majors.most_common(1)[0][0] if majors else "",
            "top_student": {
                "name": top_student["name"],
                "student_code": top_student["student_code"],
                "gpa_combined": top_student["gpa_combined"],
            } if top_student else None,
        })
    out.sort(key=lambda x: (-(x["avg_combined"] or -1), x["class_name"]))
    for i, item in enumerate(out, 1):
        item["rank"] = i if item["avg_combined"] is not None else None
    return out


def _apply_deltas(records: list[dict[str, Any]], today_key: str) -> str | None:
    if not HISTORY_DIR.exists():
        return None
    snaps = sorted(p for p in HISTORY_DIR.glob("*.json") if p.stem < today_key)
    if not snaps:
        for r in records:
            r["delta_all"] = 0
            r["delta_c10"] = 0
            r["delta_c43"] = 0
            r["delta_gpa"] = 0.0
        return None
    prev_path = snaps[-1]
    prev_data = json.loads(prev_path.read_text(encoding="utf-8"))
    prev_map = {
        (s.get("student_code") or s.get("name")): s
        for s in prev_data.get("students", [])
    }
    for r in records:
        prev = prev_map.get(r.get("student_code") or r.get("name"))
        if prev:
            r["delta_all"] = (
                prev["rank_all_combined"] - r["rank_all_combined"]
                if prev.get("rank_all_combined") and r.get("rank_all_combined")
                else 0
            )
            r["delta_c10"] = (
                prev["rank_c10_combined"] - r["rank_c10_combined"]
                if prev.get("rank_c10_combined") and r.get("rank_c10_combined")
                else 0
            )
            r["delta_c43"] = (
                prev["rank_c43_combined"] - r["rank_c43_combined"]
                if prev.get("rank_c43_combined") and r.get("rank_c43_combined")
                else 0
            )
            r["delta_gpa"] = (
                round(r["gpa_combined"] - prev["gpa_combined"], 2)
                if prev.get("gpa_combined") is not None and r.get("gpa_combined") is not None
                else 0.0
            )
        else:
            r["delta_all"] = 0
            r["delta_c10"] = 0
            r["delta_c43"] = 0
            r["delta_gpa"] = 0.0
    return prev_path.stem


def _build_subject_summary(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_subj: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in records:
        for s in r.get("subjects", []):
            by_subj[s["name"]].append(s)
    out = []
    for name, items in by_subj.items():
        eff = [s["effective_score"] for s in items if s.get("effective_score") is not None]
        tkm = [s["tkm_best"] for s in items if s.get("tkm_best") is not None]
        tbkt = [s["tbkt"] for s in items if s.get("tbkt") is not None]
        out.append({
            "subject": name,
            "credits": items[0].get("credits", 1.0),
            "student_count": len(items),
            "graded_count": len(eff),
            "tkm_count": len(tkm),
            "avg_score": round(sum(eff) / len(eff), 2) if eff else None,
            "avg_tbkt": round(sum(tbkt) / len(tbkt), 2) if tbkt else None,
            "avg_tkm": round(sum(tkm) / len(tkm), 2) if tkm else None,
            "max_score": round(max(eff), 2) if eff else None,
            "pass_rate": (
                round(100.0 * sum(1 for v in eff if v >= 5.0) / len(eff), 1) if eff else None
            ),
        })
    out.sort(key=lambda x: (-(x["student_count"]), -(x["avg_score"] or -1)))
    return out


def next_noon_vn(ref: dt.datetime | None = None) -> dt.datetime:
    cur = ref or now_vn()
    target = cur.replace(hour=12, minute=0, second=0, microsecond=0)
    if cur >= target:
        target += dt.timedelta(days=1)
    return target


def run_scrape(max_workers: int = 8) -> dict[str, Any]:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    HISTORY_DIR.mkdir(parents=True, exist_ok=True)

    if not ROSTER_PATH.exists():
        raise FileNotFoundError(f"Missing roster file: {ROSTER_PATH}")

    roster: list[dict[str, str]] = json.loads(ROSTER_PATH.read_text(encoding="utf-8"))
    cached_codes: dict[str, str] = {}
    if CACHE_CODES_PATH.exists():
        try:
            cached_codes = json.loads(CACHE_CODES_PATH.read_text(encoding="utf-8"))
        except Exception:
            cached_codes = {}

    started = now_vn()
    _set_progress(
        running=True,
        done=0,
        total=len(roster),
        matched=0,
        missing=0,
        started_at=started.isoformat(),
        message=f"Đang tra cứu điểm {len(roster)} học sinh từ cổng đào tạo...",
    )

    session_local = threading.local()
    records: list[dict[str, Any]] = []
    done = 0
    matched = 0
    missing = 0

    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
        futs = {
            pool.submit(
                _lookup_one,
                st,
                cached_codes.get(f"{st['class10']}|{st['name']}"),
                session_local,
            ): st
            for st in roster
        }
        for fut in concurrent.futures.as_completed(futs):
            rec = fut.result()
            records.append(rec)
            done += 1
            if rec["status"] in ("ok", "other_cohort"):
                matched += 1
                if rec.get("student_code"):
                    cached_codes[f"{rec['class10']}|{rec.get('roster_name', rec['name'])}"] = rec["student_code"]
            else:
                missing += 1
            _set_progress(
                done=done,
                matched=matched,
                missing=missing,
                message=f"Đã tra cứu {done}/{len(roster)} học sinh ({matched} khớp K43)...",
            )

    # Save student code cache for super-fast future updates
    CACHE_CODES_PATH.write_text(json.dumps(cached_codes, ensure_ascii=False, indent=2), encoding="utf-8")

    # Assign rankings for all 3 modes
    _assign_ranks(records, "gpa_combined", "combined")
    _assign_ranks(records, "gpa_tbkt", "tbkt")
    _assign_ranks(records, "gpa_tkm", "tkm")

    # Sort default list by combined rank
    records.sort(
        key=lambda r: (
            r["rank_all_combined"] if r.get("rank_all_combined") is not None else 99999,
            r["class10"],
            r["name"],
        )
    )

    finished = now_vn()
    today_key = finished.strftime("%Y-%m-%d")
    prev_snapshot_date = _apply_deltas(records, today_key)

    class10_summary = _build_class_summary(records, "class10")
    class43_only = [r for r in records if (r.get("class43") or "").upper().startswith("43")]
    class43_summary = _build_class_summary(class43_only, "class43")
    subject_summary = _build_subject_summary(records)

    all_comb = [r["gpa_combined"] for r in records if r.get("gpa_combined") is not None]
    all_tbkt = [r["gpa_tbkt"] for r in records if r.get("gpa_tbkt") is not None]
    all_tkm = [r["gpa_tkm"] for r in records if r.get("gpa_tkm") is not None]

    tier_counts = {
        "Xuất sắc": sum(1 for v in all_comb if v >= 9.0),
        "Giỏi": sum(1 for v in all_comb if 8.0 <= v < 9.0),
        "Khá": sum(1 for v in all_comb if 7.0 <= v < 8.0),
        "Trung bình": sum(1 for v in all_comb if 5.0 <= v < 7.0),
        "Yếu": sum(1 for v in all_comb if v < 5.0),
    }

    payload = {
        "updated_at": finished.isoformat(),
        "updated_at_display": finished.strftime("%H:%M:%S %d/%m/%Y (GMT+7)"),
        "snapshot_date": today_key,
        "previous_snapshot_date": prev_snapshot_date,
        "next_update_at": next_noon_vn(finished).isoformat(),
        "next_update_display": next_noon_vn(finished).strftime("%H:%M %d/%m/%Y (GMT+7)"),
        "duration_seconds": round((finished - started).total_seconds(), 1),
        "source_url": PORTAL_URL,
        "stats": {
            "total_roster": len(roster),
            "matched_k43": sum(1 for r in records if r["status"] == "ok"),
            "other_cohort": sum(1 for r in records if r["status"] == "other_cohort"),
            "not_found": sum(1 for r in records if r["status"] == "not_found"),
            "errors": sum(1 for r in records if r["status"] == "error"),
            "graded_combined": len(all_comb),
            "graded_tbkt": len(all_tbkt),
            "graded_tkm": len(all_tkm),
            "avg_combined": round(sum(all_comb) / len(all_comb), 2) if all_comb else None,
            "avg_tbkt": round(sum(all_tbkt) / len(all_tbkt), 2) if all_tbkt else None,
            "avg_tkm": round(sum(all_tkm) / len(all_tkm), 2) if all_tkm else None,
            "max_combined": round(max(all_comb), 2) if all_comb else None,
            "class10_count": len(class10_summary),
            "class43_count": len(class43_summary),
            "tier_counts": tier_counts,
        },
        "class10_summary": class10_summary,
        "class43_summary": class43_summary,
        "subject_summary": subject_summary,
        "students": records,
    }

    # Atomic write latest.json
    tmp_latest = LATEST_PATH.with_suffix(".tmp")
    tmp_latest.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp_latest, LATEST_PATH)

    # Save compact daily snapshot in history/
    compact_snap = {
        "snapshot_date": today_key,
        "updated_at": finished.isoformat(),
        "stats": payload["stats"],
        "class10_summary": class10_summary,
        "class43_summary": class43_summary,
        "students": [
            {
                "student_code": r["student_code"],
                "name": r["name"],
                "class10": r["class10"],
                "class43": r["class43"],
                "gpa_combined": r["gpa_combined"],
                "gpa_tbkt": r["gpa_tbkt"],
                "gpa_tkm": r["gpa_tkm"],
                "rank_all_combined": r["rank_all_combined"],
                "rank_c10_combined": r["rank_c10_combined"],
                "rank_c43_combined": r["rank_c43_combined"],
            }
            for r in records
        ],
    }
    snap_path = HISTORY_DIR / f"{today_key}.json"
    snap_path.write_text(json.dumps(compact_snap, ensure_ascii=False), encoding="utf-8")

    # Meta file
    history_dates = sorted(p.stem for p in HISTORY_DIR.glob("*.json"))
    meta = {
        "updated_at": payload["updated_at"],
        "updated_at_display": payload["updated_at_display"],
        "next_update_at": payload["next_update_at"],
        "next_update_display": payload["next_update_display"],
        "schedule": "12:00 trưa mỗi ngày (GMT+7 / Asia/Ho_Chi_Minh)",
        "history_dates": history_dates,
        "stats": payload["stats"],
    }
    META_PATH.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    # Mirror static JSON bundle into public/data/ for 100% free GitHub Pages hosting
    PUBLIC_DATA_DIR.mkdir(parents=True, exist_ok=True)
    PUBLIC_HISTORY_DIR.mkdir(parents=True, exist_ok=True)
    latest_text = LATEST_PATH.read_text(encoding="utf-8")
    (PUBLIC_DATA_DIR / "latest.json").write_text(latest_text, encoding="utf-8")
    (PUBLIC_DATA_DIR / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    (PUBLIC_HISTORY_DIR / "index.json").write_text(
        json.dumps({"dates": history_dates}, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (PUBLIC_HISTORY_DIR / f"{today_key}.json").write_text(
        snap_path.read_text(encoding="utf-8"), encoding="utf-8"
    )

    _set_progress(
        running=False,
        done=len(roster),
        total=len(roster),
        matched=payload["stats"]["matched_k43"],
        missing=len(roster) - payload["stats"]["matched_k43"],
        message=f"Hoàn tất lúc {finished.strftime('%H:%M:%S %d/%m/%Y')}",
    )
    return payload


if __name__ == "__main__":
    print(f"[{now_vn().strftime('%H:%M:%S')}] Starting scrape of roster from {PORTAL_URL}...")
    data = run_scrape(max_workers=8)
    print(json.dumps(data["stats"], ensure_ascii=False, indent=2))
    print("\nTop 5 Class 10 summary:")
    for c in data["class10_summary"]:
        print(f"  #{c['rank']} {c['class_name']}: avg={c['avg_combined']} ({c['graded_count']}/{c['student_count']} HS)")
    print("\nTop Class 43 summary:")
    for c in data["class43_summary"]:
        print(f"  #{c['rank']} {c['class_name']}: avg={c['avg_combined']} ({c['graded_count']}/{c['student_count']} HS) - {c['primary_major']}")
    print("\nTop 10 Students:")
    for s in data["students"][:10]:
        print(f"  #{s['rank_all_combined']} {s['name']} ({s['class10']} / {s['class43']} / {s['student_code']}): TB={s['gpa_combined']} TBKT={s['gpa_tbkt']} TKM={s['gpa_tkm']} ({s['graded_tkm']}/{s['total_subjects']} có TKM)")
    issues = [s for s in data["students"] if s["status"] != "ok"]
    if issues:
        print(f"\nIssues ({len(issues)}):")
        for s in issues[:20]:
            print(f"  [{s['status']}] {s['class10']} {s['name']} -> {s.get('class43')} {s.get('cohort')} {s.get('error', '')}")
