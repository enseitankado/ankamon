#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Ankamon çekirdeği ve eklentileri için sürüm yönetimi (kullanıcı isteği 2026-12-12).

Her depo (çekirdek ve her ext/<ad>) kökünde iki dosya taşır:
  VERSION       tek satır: X.Y.Z
  CHANGELOG.md  en yeni sürüm üstte; her sürüm "## X.Y.Z — YYYY-AA-GG" başlığı ve "- madde" satırlarıdır.

Sistem ▸ Güncelle bu iki dosyayı uzak depodan okur: kurulu sürüm / son sürüm ve aradaki sürümlerin notları buradan gelir
(scripts/ankamon-update-host.sh → update-status → Core\\UpdateControl → arayüz). Etiket (vX.Y.Z) yalnız işarettir.

Kullanım:
  ankamon-surum.py durum                       bileşenlerin sürümü ve son sürümden beri kaç değişiklik olduğu
  ankamon-surum.py taslak <bileşen>            son sürümden beri yapılan değişikliklerin listesi (not yazmak için ham madde)
  ankamon-surum.py artir <bileşen> --notlar <dosya|->  [--tur patch|minor|major | --surum X.Y.Z] [--push] [--kuru]

<bileşen>: "ankamon" (çekirdek), eklenti adı (ör. windows) ya da bir depo dizini yolu.
`artir` yalnız yerelde çalışır: VERSION + CHANGELOG.md'yi günceller, "Sürüm X.Y.Z" commit'i ve vX.Y.Z etiketini atar.
Uzağa itmek yayımlamaktır; yalnız --push verilirse yapılır (dal + etiket). Çalışma ağacındaki başka (commit edilmemiş)
değişikliklere dokunulmaz, commit'e girmez.

Sürüm notları (--notlar): her satır "- " ile başlayan sade Türkçe maddeler (en çok 12). Son kullanıcıya göre yazılır:
commit kodu, dosya/işlev adı ya da iç ayrıntı yok; yalnız önemli değişiklikler tek tek, küçük düzeltmeler genel bir madde.
"""
from __future__ import annotations

import argparse
import datetime
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VERSION_RE = re.compile(r"^\d+\.\d+\.\d+$")
SHA_RE = re.compile(r"\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b")
MAX_NOTES = 12
MAX_NOTE_LEN = 220


class Hata(Exception):
    pass


def git(repo: Path, *args: str, check: bool = True) -> str:
    p = subprocess.run(["git", "-c", f"safe.directory={repo}", "-C", str(repo), *args],
                       capture_output=True, text=True)
    if check and p.returncode != 0:
        raise Hata(f"git {' '.join(args)} başarısız: {p.stderr.strip() or p.stdout.strip()}")
    return p.stdout.strip()


def ext_dir(root: Path) -> Path:
    return Path(os.environ.get("ANKAMON_EXT_DIR") or root / "ext")


def resolve(name: str, root: Path) -> Path:
    if name in ("ankamon", "cekirdek", "çekirdek", "core"):
        repo = root
    elif "/" in name or name.startswith("."):
        repo = Path(name).resolve()
    else:
        repo = ext_dir(root) / name
    if not (repo / ".git").exists():
        raise Hata(f"Depo bulunamadı: {repo}")
    return repo


def components(root: Path) -> list[tuple[str, Path]]:
    out = [("ankamon", root)]
    d = ext_dir(root)
    if d.is_dir():
        out += [(p.name, p) for p in sorted(d.iterdir()) if (p / ".git").exists()]
    return out


def version_of(repo: Path) -> str | None:
    f = repo / "VERSION"
    if f.is_file():
        v = f.read_text(encoding="utf-8").strip().splitlines()[0:1]
        if v and VERSION_RE.match(v[0].strip()):
            return v[0].strip()
    return None


def last_release(repo: Path) -> tuple[str | None, str | None]:
    """(sürüm, commit) — VERSION'u en son değiştiren commit; yoksa en son vX.Y.Z etiketi; ikisi de yoksa (None, None)."""
    sha = git(repo, "log", "-1", "--format=%H", "--", "VERSION", check=False)
    ver = version_of(repo)
    if sha and ver:
        return ver, sha
    tag = git(repo, "describe", "--tags", "--abbrev=0", "--match", "v[0-9]*.[0-9]*.[0-9]*", check=False)
    if tag and VERSION_RE.match(tag[1:]):
        return tag[1:], git(repo, "rev-list", "-n1", tag)
    return None, None


def commits_since(repo: Path, base: str | None) -> list[tuple[str, str]]:
    rng = [f"{base}..HEAD"] if base else ["-n", "300", "HEAD"]
    rows = git(repo, "log", "--no-merges", "--format=%h%x09%s", *rng).splitlines()
    return [tuple(r.split("\t", 1)) for r in rows if "\t" in r]  # type: ignore[misc]


def bump(version: str | None, tur: str) -> str:
    if version is None:
        return "0.1.0"
    a, b, c = (int(x) for x in version.split("."))
    return {"major": f"{a + 1}.0.0", "minor": f"{a}.{b + 1}.0", "patch": f"{a}.{b}.{c + 1}"}[tur]


def parse_notes(text: str) -> list[str]:
    notes: list[str] = []
    for n, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line:
            continue
        m = re.match(r"^[-*•]\s+(.+)$", line)
        if not m:
            raise Hata(f"Not satırı {n} \"- \" ile başlamıyor: {line[:60]}")
        item = m.group(1).strip()
        if len(item) > MAX_NOTE_LEN:
            raise Hata(f"Not satırı {n} çok uzun ({len(item)} > {MAX_NOTE_LEN}); kısaltın.")
        if SHA_RE.search(item) or "kullanıcı isteği" in item.lower():
            raise Hata(f"Not satırı {n} iç ayrıntı içeriyor (commit kodu / \"kullanıcı isteği\"): {item[:60]}")
        notes.append(item)
    if not notes:
        raise Hata("Sürüm notu boş.")
    if len(notes) > MAX_NOTES:
        raise Hata(f"En çok {MAX_NOTES} madde yazılabilir ({len(notes)} var); küçükleri genel bir maddede toplayın.")
    return notes


def spdx_values(repo: Path) -> tuple[str, str] | None:
    """Deponun README.md başlığındaki (ya da REUSE.toml'daki ilk beyandan) telif + lisans değerleri."""
    for name, rx in (("README.md", r"SPDX-FileCopyrightText:\s*(.+?)\s*\n.*?SPDX-License-Identifier:\s*(\S+)"),
                     ("REUSE.toml", r'SPDX-FileCopyrightText\s*=\s*"([^"]+)".*?SPDX-License-Identifier\s*=\s*"([^"]+)"')):
        f = repo / name
        if f.is_file():
            m = re.search(rx, f.read_text(encoding="utf-8")[:4000], re.S)
            if m:
                return m.group(1).strip(), m.group(2).strip()
    return None


def ensure_reuse(repo: Path, vals: tuple[str, str] | None) -> bool:
    """REUSE.toml varsa ve VERSION'u kapsamıyorsa beyan ekler (reuse lint temiz kalsın). Değiştiyse True."""
    f = repo / "REUSE.toml"
    if not f.is_file() or re.search(r'["\']VERSION["\']', f.read_text(encoding="utf-8")):
        return False
    if not vals:
        print("uyarı: REUSE.toml'a VERSION beyanı eklenemedi (telif/lisans değeri bulunamadı); `reuse lint` kontrol edin.", file=sys.stderr)
        return False
    with f.open("a", encoding="utf-8") as fh:
        fh.write(f'\n# Sürüm numarası (scripts/ankamon-surum.py üretir).\n[[annotations]]\npath = "VERSION"\nprecedence = "aggregate"\n'
                 f'SPDX-FileCopyrightText = "{vals[0]}"\nSPDX-License-Identifier = "{vals[1]}"\n')
    return True


def write_changelog(repo: Path, version: str, notes: list[str]) -> None:
    f = repo / "CHANGELOG.md"
    today = datetime.date.today().isoformat()
    section = f"## {version} — {today}\n\n" + "\n".join(f"- {n}" for n in notes) + "\n"
    if f.is_file():
        old = f.read_text(encoding="utf-8")
        i = old.find("\n## ")
        if old.startswith("## "):
            i = -1
            new = section + "\n" + old
        elif i >= 0:
            new = old[: i + 1] + section + "\n" + old[i + 1:]
        else:
            new = old.rstrip("\n") + "\n\n" + section
    else:
        vals = spdx_values(repo)
        head = (f"<!--\nSPDX-FileCopyrightText: {vals[0]}\nSPDX-License-Identifier: {vals[1]}\n-->\n\n" if vals else "")
        new = head + "# Sürüm notları\n\n" + section
    f.write_text(new, encoding="utf-8")


def cmd_durum(root: Path, _a: argparse.Namespace) -> None:
    print(f"{'bileşen':<16}{'sürüm':<10}{'son sürümden beri':<20}durum")
    for name, repo in components(root):
        ver, base = last_release(repo)
        n = len(commits_since(repo, base)) if base or (repo / ".git").exists() else 0
        dirty = " (commit edilmemiş değişiklik var)" if git(repo, "status", "--porcelain", "--untracked-files=no") else ""
        print(f"{name:<16}{ver or '—':<10}{(str(n) + ' değişiklik') if base else 'sürüm yok':<20}{dirty.strip()}")


def cmd_taslak(root: Path, a: argparse.Namespace) -> None:
    repo = resolve(a.bilesen, root)
    ver, base = last_release(repo)
    rows = commits_since(repo, base)
    print(f"# {a.bilesen}: son sürüm {ver or 'yok'}; o günden beri {len(rows)} değişiklik (yeni → eski)")
    for sha, subj in rows:
        print(f"{sha}\t{subj[:300]}")


def cmd_artir(root: Path, a: argparse.Namespace) -> None:
    repo = resolve(a.bilesen, root)
    notes = parse_notes(sys.stdin.read() if a.notlar == "-" else Path(a.notlar).read_text(encoding="utf-8"))
    if git(repo, "diff", "--cached", "--name-only"):
        raise Hata("Hazırlanmış (staged) değişiklik var; önce commit'leyin ya da geri alın (sürüm commit'ine karışmasın).")
    ver, base = last_release(repo)
    if base and not commits_since(repo, base) and not a.zorla:
        raise Hata(f"{ver} sürümünden beri değişiklik yok; sürüm artırılmadı (zorlamak için --zorla).")
    new = a.surum or bump(ver, a.tur)
    if not VERSION_RE.match(new):
        raise Hata(f"Geçersiz sürüm: {new}")
    if git(repo, "tag", "-l", f"v{new}"):
        raise Hata(f"v{new} etiketi zaten var.")
    print(f"{a.bilesen}: {ver or 'sürüm yok'} → {new}")
    for n in notes:
        print(f"  - {n}")
    if a.kuru:
        print("(kuru çalıştırma: hiçbir dosya değişmedi)")
        return
    (repo / "VERSION").write_text(new + "\n", encoding="utf-8")
    write_changelog(repo, new, notes)
    files = ["VERSION", "CHANGELOG.md"] + (["REUSE.toml"] if ensure_reuse(repo, spdx_values(repo)) else [])
    git(repo, "add", "--", *files)
    msg = f"Sürüm {new}\n\n" + "\n".join(f"- {n}" for n in notes)
    git(repo, "commit", "-q", "-m", msg, "--", *files)
    git(repo, "tag", "-a", f"v{new}", "-m", f"{a.bilesen} {new}\n\n" + "\n".join(f"- {n}" for n in notes))
    print(f"Sürüm {new} hazır (commit + v{new} etiketi, henüz uzağa itilmedi).")
    if a.push:
        git(repo, "push", "origin", "HEAD")
        git(repo, "push", "origin", f"v{new}")
        print("Uzağa itildi (dal + etiket).")
    else:
        print(f"Yayımlamak için: git -C {repo} push origin HEAD v{new}")


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--kok", default=str(ROOT), help="Ankamon çekirdek deposunun dizini (varsayılan: bu betiğin deposu)")
    sub = p.add_subparsers(dest="komut", required=True)
    sub.add_parser("durum")
    t = sub.add_parser("taslak")
    t.add_argument("bilesen")
    r = sub.add_parser("artir")
    r.add_argument("bilesen")
    r.add_argument("--notlar", required=True, help="not dosyası ya da - (stdin)")
    r.add_argument("--tur", choices=["patch", "minor", "major"], default="patch")
    r.add_argument("--surum", help="açık sürüm numarası (ör. 1.0.0); verilirse --tur yok sayılır")
    r.add_argument("--push", action="store_true", help="dalı ve etiketi uzağa it (yayımlar)")
    r.add_argument("--kuru", action="store_true", help="hiçbir şey yazmadan ne olacağını göster")
    r.add_argument("--zorla", action="store_true", help="son sürümden beri değişiklik olmasa da sürüm ver")
    a = p.parse_args()
    root = Path(a.kok).resolve()
    try:
        {"durum": cmd_durum, "taslak": cmd_taslak, "artir": cmd_artir}[a.komut](root, a)
    except Hata as e:
        print(f"hata: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
