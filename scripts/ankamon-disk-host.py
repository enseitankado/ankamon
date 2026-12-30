# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
# Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com>
# https://github.com/enseitankado/ankamon
#
# Bu program özgür yazılımdır: Free Software Foundation tarafından yayımlanan
# GNU Affero Genel Kamu Lisansı'nın 3. sürümü ya da (tercihinize bağlı olarak)
# daha sonraki herhangi bir sürümü koşulları altında yeniden dağıtabilir ve/veya
# değiştirebilirsiniz.
#
# Bu program yararlı olması umuduyla dağıtılmaktadır, ancak HİÇBİR GARANTİSİ
# YOKTUR; satılabilirlik veya belirli bir amaca uygunluk garantisi dahi
# verilmez. Ayrıntılar için GNU Affero Genel Kamu Lisansı'na bakınız.
#
# Bu programla birlikte GNU Affero Genel Kamu Lisansı'nın bir kopyasını (LICENSE
# dosyası) almış olmalısınız. Almadıysanız <https://www.gnu.org/licenses/>
# adresine bakınız.
#
# Bu dosyadan (sınıf, işlev ya da işlev içi kod bloğu dahil) alınan her türlü
# parça da AGPL-3.0-or-later ile lisanslıdır: parçayı kullanan türev eser aynı
# lisansla yayımlanmalı, bu telif/atıf bildirimi ve değişiklik notu
# korunmalıdır; değiştirilmiş sürüm ağ üzerinden hizmet olarak sunulursa
# kullanıcılarına kaynak kodu sunulmalıdır (AGPLv3 madde 4, 5, 7(b) ve 13).

"""Ana makinenin takılı diskleri (Sistem ▸ Yedekler ▸ Kopya yeri ▸ «Takılı disk» ve Harici disk; kullanıcı isteği 2026-12-30).

Konteyner ana makinenin disklerini göremez. İstek <hostctl>/disk-request dosyasına düşer (systemd ankamon-disk.path), yanıt
disk-result'a yazılır; ikisi de JSON'dur ve «id» ile eşleşir:

  {"id", "op": "list"}            → {"id", "ok": true, "diskler": [{kimlik, ad, etiket, boyut, bicim, baglanti, engel}]}
  {"id", "op": "mount", "kimlik"} → disk çalışan Ankamon konteynerinde /mnt/ankamon-disk/<kimlik> altında görünür
  {"id", "op": "health", "kimlik"} → {"id", "ok": true, "metin", "tur"} — smartctl çıktısı; Ankamon yorumlar (anomaly/disk_health.py)

Ankamon'un, sistemin ya da takas alanının bulunduğu disk hiç listelenmez ve bağlanmaz. Disk ana makinede bağlı kalmaz: dosya sistemi
kısa süre bağlanır, bağın kopyası konteynere taşınır (open_tree + move_mount, çekirdek 5.2+), ana makinedeki bağ hemen çözülür. Böylece
konteyner işi bitince diski kendi çözer, konteyner kapanırsa çekirdek çözer; compose ayarı ya da yeniden başlatma gerekmez.
Kuran: scripts/ankamon-yardimci-kur.sh. Bağımsız değişken: <hostctl dizini>.
"""

import ctypes
import glob
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

KIMLIK = re.compile(r"[0-9A-Za-z-]{4,64}")
HEDEF = "/mnt/ankamon-disk"      # konteynerin içinde
GECICI = "/run/ankamon-disk"     # ana makinede, birkaç saniye
BICIMLER = {"ext2": "ext2", "ext3": "ext3", "ext4": "ext4", "xfs": "XFS", "btrfs": "Btrfs", "f2fs": "F2FS", "ntfs": "NTFS", "exfat": "exFAT", "vfat": "FAT32"}
ENGELLER = {"crypto_LUKS": "Şifreli; önce sunucuda kilidi açılmalı", "": "Biçimlendirilmemiş", "LVM2_member": "", "linux_raid_member": "",
            "swap": "", "zfs_member": "Bu biçim desteklenmiyor (ZFS)"}   # boş metin: hiç gösterilmez
EN_KUCUK = 512 * 1024 * 1024     # daha küçük bölümler (açılış bölümü gibi) yedeğe yetmez
SYS_OPEN_TREE, SYS_MOVE_MOUNT = 428, 429   # bütün mimarilerde aynı
AT_FDCWD, OPEN_TREE_CLONE, MOVE_MOUNT_F_EMPTY_PATH, CLONE_NEWNS = -100, 1, 4, 0x20000


class Hata(Exception):
    pass


def calistir(*komut, sure=60):
    return subprocess.run(komut, capture_output=True, text=True, errors="replace", timeout=sure, env={**os.environ, "LC_ALL": "C"})


def agac():
    """lsblk ağacı; eski util-linux MOUNTPOINTS bilmez, gerek de yok."""
    r = calistir("lsblk", "-J", "-b", "-o", "NAME,PATH,TYPE,SIZE,FSTYPE,LABEL,UUID,MODEL,VENDOR,TRAN,RM,RO,ROTA")
    if r.returncode:
        raise Hata("Diskler okunamadı: " + (r.stderr.strip() or "lsblk çalışmadı")[:200])
    return json.loads(r.stdout).get("blockdevices") or []


def sistem_yollari(veri):
    """Sistemin ve Ankamon'un durduğu aygıtlar (üst diskleriyle)."""
    kaynaklar = set()
    docker = calistir("docker", "info", "--format", "{{.DockerRootDir}}").stdout.strip() or "/var/lib/docker"
    for yol in ("/", "/boot", "/boot/efi", "/usr", "/var", docker, veri):
        r = calistir("findmnt", "-no", "SOURCE", "-T", yol)
        if r.returncode == 0:
            kaynaklar.update(s.split("[")[0] for s in r.stdout.split() if s.startswith("/dev/"))
    try:
        with open("/proc/swaps", encoding="ascii", errors="replace") as f:
            kaynaklar.update(s.split()[0] for s in f.readlines()[1:] if s.startswith("/dev/"))
    except OSError:
        pass
    out = set()
    for k in kaynaklar:
        r = calistir("lsblk", "-nsrpo", "NAME", k)
        out.update(r.stdout.split() if r.returncode == 0 else [k])
    return out


def bolumler(aygit):
    alt = aygit.get("children") or []
    return [b for c in alt for b in bolumler(c)] if alt else [aygit]


def yollar(aygit):
    return {aygit["path"]} | {y for c in aygit.get("children") or [] for y in yollar(c)}


def diskler(veri, agaci=None, sistem=None):
    """Kullanılabilecek bölümler ve görünen ama kullanılamayanlar (engel). path yalnız burada kullanılır, arayüze gitmez."""
    sistem = sistem_yollari(veri) if sistem is None else sistem
    out = []
    for disk in agac() if agaci is None else agaci:
        if disk["type"] in ("rom", "loop", "ram", "zram") or disk["path"].startswith("/dev/zram") or yollar(disk) & sistem:
            continue
        model = " ".join(p.strip() for p in (disk.get("vendor") or "", disk.get("model") or "") if p.strip()).replace("_", " ")
        parcalar = bolumler(disk)
        for b in parcalar:
            fs, boyut = b.get("fstype") or "", int(b.get("size") or 0)
            if boyut < EN_KUCUK or (fs not in BICIMLER and not ENGELLER.get(fs, "Bu biçim desteklenmiyor")) or (not fs and len(parcalar) > 1):
                continue
            engel = "" if fs in BICIMLER else ENGELLER.get(fs, f"Bu biçim desteklenmiyor ({fs})")
            if not engel and not KIMLIK.fullmatch(b.get("uuid") or ""):
                engel = "Diskin kimliği okunamadı"
            if not engel and b.get("ro"):
                engel = "Yazmaya karşı korumalı"
            out.append({"kimlik": b.get("uuid") or "", "ad": model[:60] or "Disk", "etiket": (b.get("label") or "")[:60], "boyut": boyut,
                        "bicim": BICIMLER.get(fs, fs), "baglanti": "USB" if disk.get("tran") == "usb" or disk.get("rm") else "dahili",
                        "engel": engel, "path": b["path"], "fs": fs, "disk": disk["path"], "doner": bool(disk.get("rota"))})
    kimlikler = [d["kimlik"] for d in out]
    for d in out:
        if not d["engel"] and kimlikler.count(d["kimlik"]) > 1:
            d["engel"] = "Aynı kimlikli iki disk takılı; birini çıkarın"
    return out


def konteyner(veri):
    """/data'sı bu veri dizini olan çalışan konteynerin süreç kimliği: ad ve proje adı değişse de bulunur."""
    kimlikler = calistir("docker", "ps", "-q").stdout.split()
    bicim = '{{.State.Pid}} {{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}'
    for satir in calistir("docker", "inspect", "--format", bicim, *kimlikler).stdout.splitlines() if kimlikler else []:
        pid, _, kaynak = satir.partition(" ")
        if kaynak and int(pid) > 1 and os.path.realpath(kaynak) == os.path.realpath(veri):
            return int(pid)
    raise Hata("Çalışan Ankamon bulunamadı")


def syscall(no, *degerler):
    libc = ctypes.CDLL(None, use_errno=True)
    libc.syscall.restype = ctypes.c_long
    sonuc = libc.syscall(ctypes.c_long(no), *degerler)
    if sonuc < 0:
        no = ctypes.get_errno()
        raise OSError(no, os.strerror(no))
    return sonuc


def tasi(kaynak, pid, hedef):
    """kaynak bağının kopyasını pid'nin bağ alanındaki hedefe takar. Ad alanına giren alt süreç konteynerden program çalıştırmaz."""
    agac_fd = syscall(SYS_OPEN_TREE, ctypes.c_int(AT_FDCWD), os.fsencode(kaynak), ctypes.c_uint(OPEN_TREE_CLONE | os.O_CLOEXEC))
    ns = os.open(f"/proc/{pid}/ns/mnt", os.O_RDONLY | os.O_CLOEXEC)
    oku, yaz = os.pipe()
    cocuk = os.fork()
    if cocuk == 0:
        try:
            libc = ctypes.CDLL(None, use_errno=True)
            if libc.setns(ns, CLONE_NEWNS):
                raise OSError(ctypes.get_errno(), "konteynere girilemedi")
            os.makedirs(hedef, 0o700, exist_ok=True)
            if os.path.realpath(hedef) != hedef:
                raise OSError(0, "bağlama noktası geçersiz")
            syscall(SYS_MOVE_MOUNT, ctypes.c_int(agac_fd), b"", ctypes.c_int(AT_FDCWD), os.fsencode(hedef), ctypes.c_uint(MOVE_MOUNT_F_EMPTY_PATH))
        except BaseException as e:  # noqa: BLE001 — alt süreç üst sürecin koduna dönmemeli
            os.write(yaz, str(e).encode()[:300])
            os._exit(1)
        os._exit(0)
    os.close(yaz)
    with os.fdopen(oku, "rb") as f:
        ileti = f.read().decode("utf-8", "replace")
    _, durum = os.waitpid(cocuk, 0)
    os.close(agac_fd)
    os.close(ns)
    if durum:
        raise Hata(f"Disk Ankamon'a bağlanamadı: {ileti or 'bilinmeyen hata'}")


def bagla(kimlik, veri):
    disk = next((d for d in diskler(veri) if d["kimlik"] == kimlik), None)
    if disk is None:
        raise Hata("takılı değil")
    if disk["engel"]:
        raise Hata(disk["engel"])
    pid = konteyner(veri)
    hedef = f"{HEDEF}/{kimlik}"
    # Masaüstü diski kendiliğinden açmış olabilir: ikinci kez bağlamak bazı biçimlerde olmaz, var olan bağın kopyası taşınır.
    r = calistir("findmnt", "-rno", "TARGET,FSROOT", "-S", disk["path"])
    for satir in r.stdout.splitlines() if r.returncode == 0 else []:
        yol, _, kok = satir.rpartition(" ")
        if kok == "/":
            return tasi(yol.encode().decode("unicode_escape").encode("latin-1").decode("utf-8", "replace"), pid, hedef)
    gecici = f"{GECICI}/{kimlik}"
    os.makedirs(gecici, 0o700, exist_ok=True)
    secenek = "nosuid,nodev,noexec,noatime" + (",uid=0,gid=0,umask=077" if disk["fs"] in ("vfat", "exfat", "ntfs") else "")
    # Yeni çekirdeklerde NTFS sürücüsünün adı ntfs3; yoksa (ntfs-3g kuruluysa) mount kendisi bulur.
    denemeler = [["-t", "ntfs3"], []] if disk["fs"] == "ntfs" else [["-t", disk["fs"]]]
    for tur in denemeler:
        r = calistir("mount", *tur, "-o", secenek, disk["path"], gecici, sure=120)
        if r.returncode == 0:
            break
    else:
        ileti = (r.stderr.strip().splitlines() or ["bilinmeyen hata"])[-1][:200]
        raise Hata("Disk açılamadı" + (". Windows'ta düzgün çıkarılmamış olabilir: diski Windows'a takıp «Güvenle kaldır» ile çıkarın" if disk["fs"] == "ntfs" else f": {ileti}"))
    try:
        tasi(gecici, pid, hedef)
    finally:
        calistir("umount", gecici)
        os.rmdir(gecici)
    return None


def smartctl(veri):
    """(program, geçici dizin): kurulu smartctl; yoksa Ankamon'un kendi SMART önbelleğindeki paketten açılan. Sisteme bir şey kurulmaz."""
    yol = shutil.which("smartctl", path="/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/sbin:/usr/local/bin")
    if yol:
        return yol, None
    mimari = calistir("dpkg", "--print-architecture").stdout.strip() if shutil.which("dpkg") else ""
    paketler = sorted(glob.glob(f"{veri}/smart-cache/apt/*/*/{mimari}/smartmontools_*_{mimari}.deb")) if mimari else []
    if not paketler:
        return None, None
    gecici = tempfile.mkdtemp(prefix="ankamon-smart-")
    calistir("dpkg-deb", "-x", paketler[-1], gecici)
    yol = f"{gecici}/usr/sbin/smartctl"
    return (yol if os.access(yol, os.X_OK) else None), gecici


def saglik(kimlik, veri):
    """Diskin SMART verisi. USB kutular köprü türü ister: önce kendiliğinden, tanınmazsa SAT ile denenir."""
    disk = next((d for d in diskler(veri) if d["kimlik"] == kimlik), None)
    if disk is None:
        raise Hata("takılı değil")
    yol, gecici = smartctl(veri)
    try:
        if not yol:
            raise Hata("sunucuda SMART aracı yok (smartmontools)")
        metin = ""
        for tur in ([], ["-d", "sat"], ["-d", "sat,12"]):
            try:
                metin = calistir(yol, "-a", *tur, disk["disk"], sure=25).stdout
            except subprocess.TimeoutExpired:
                raise Hata("disk yanıt vermedi") from None
            if "SMART overall-health" in metin or "SMART Health Status" in metin:
                break
        return {"metin": metin[:60000], "tur": "HDD" if disk["doner"] else "SSD"}
    finally:
        if gecici:
            shutil.rmtree(gecici, ignore_errors=True)


def main():
    ctl = sys.argv[1].rstrip("/")
    veri = os.path.dirname(ctl)
    try:
        with open(f"{ctl}/disk-request", encoding="utf-8") as f:
            istek = json.load(f)
    except FileNotFoundError:
        return
    except ValueError:
        istek = {}
    os.remove(f"{ctl}/disk-request")
    yanit = {"id": str(istek.get("id", ""))[:64]}
    try:
        if istek.get("op") == "list":
            yanit |= {"ok": True, "diskler": [{k: v for k, v in d.items() if k not in ("path", "fs", "disk")} for d in diskler(veri)]}
        elif istek.get("op") == "mount" and KIMLIK.fullmatch(str(istek.get("kimlik", ""))):
            bagla(istek["kimlik"], veri)
            yanit["ok"] = True
        elif istek.get("op") == "health" and KIMLIK.fullmatch(str(istek.get("kimlik", ""))):
            yanit |= {"ok": True, **saglik(istek["kimlik"], veri)}
        else:
            raise Hata("Geçersiz istek")
    except (Hata, OSError, ValueError, subprocess.SubprocessError) as e:
        yanit |= {"ok": False, "hata": str(e)}
    with open(f"{ctl}/disk-result.tmp", "w", encoding="utf-8") as f:
        json.dump(yanit, f, ensure_ascii=False)
    os.replace(f"{ctl}/disk-result.tmp", f"{ctl}/disk-result")


if __name__ == "__main__":
    main()
