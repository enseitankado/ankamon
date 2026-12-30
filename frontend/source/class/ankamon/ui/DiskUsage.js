/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
 * Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com>
 * https://github.com/enseitankado/ankamon
 *
 * Bu program özgür yazılımdır: Free Software Foundation tarafından yayımlanan
 * GNU Affero Genel Kamu Lisansı'nın 3. sürümü ya da (tercihinize bağlı olarak)
 * daha sonraki herhangi bir sürümü koşulları altında yeniden dağıtabilir ve/veya
 * değiştirebilirsiniz.
 *
 * Bu program yararlı olması umuduyla dağıtılmaktadır, ancak HİÇBİR GARANTİSİ
 * YOKTUR; satılabilirlik veya belirli bir amaca uygunluk garantisi dahi
 * verilmez. Ayrıntılar için GNU Affero Genel Kamu Lisansı'na bakınız.
 *
 * Bu programla birlikte GNU Affero Genel Kamu Lisansı'nın bir kopyasını (LICENSE
 * dosyası) almış olmalısınız. Almadıysanız <https://www.gnu.org/licenses/>
 * adresine bakınız.
 *
 * Bu dosyadan (sınıf, işlev ya da işlev içi kod bloğu dahil) alınan her türlü
 * parça da AGPL-3.0-or-later ile lisanslıdır: parçayı kullanan türev eser aynı
 * lisansla yayımlanmalı, bu telif/atıf bildirimi ve değişiklik notu
 * korunmalıdır; değiştirilmiş sürüm ağ üzerinden hizmet olarak sunulursa
 * kullanıcılarına kaynak kodu sunulmalıdır (AGPLv3 madde 4, 5, 7(b) ve 13).
 */

/**
 * "Disk kullanımı" sayfasının (bkz. page.DiskUsage — Sistem altında, 'logs.manage' yetkisiyle)
 * veri sekmeleri: log türleri (sistem, komut), rsyslog log kuyruğu, sensör
 * verileri, görev kuyruğu, bakım raporları ve yedekler (/data/backups).
 * Her sekme bir ui.DiskUsageTab'dır; burada yalnız türlere özgü sütunlar, yükleme ve silme istekleri
 * tanımlanır (backend: LogStatsApi, LogQueueStatsApi, MetricStatsApi, JobStatsApi, BackupStatsApi).
 */
qx.Class.define("ankamon.ui.DiskUsage", {
  type: "static",

  statics: {
    JOB_STATUS: { queued: "Kuyrukta", running: "Çalışıyor", done: "Tamamlandı", failed: "Hatalı" },
    BACKUP_KIND: { full: "Tam (loglar + sensör dahil)", config: "Yapılandırma", grafana: "Grafana", files: "Dosya depoları (/data)",
      pre: "Güncelleme öncesi", home: "Ev dizini (cihazlardan)", nokta: "Yedek noktası kaydı", opened: "Geri dönmek için açılan", other: "Diğer" },
    /** Türün ekranında görünen kısa açıklama: ne olduğu ve neden tutulduğu (kullanıcı isteği 2026-12-30). Uzunu «?»de (ui.DiskUsageHelp). */
    ABOUT: {
      system: "Tahtaların ve bilgisayarların tuttuğu olay kayıtları: açılma, kapanma, oturum açma, hatalar. Bir cihaz sorun çıkardığında «ne oldu, ne zaman oldu?» sorusunun yanıtı burada aranır.",
      command: "Ankamon'dan cihazlarda çalıştırılan komutların kaydı. Kimin, ne zaman, hangi cihazda ne yaptığı sonradan görülebilsin diye tutulur.",
      queue: "Cihazlardan gelen logların veritabanına yazılmadan önce kısa süre beklediği yer. Veritabanı o an kapalıysa loglar kaybolmasın diye vardır; normalde boştur.",
      metrics: "Cihazların sıcaklık, işlemci, bellek ve disk ölçümleri. Grafikler bunlardan çizilir; ısınan ya da diski dolan cihaz böyle erken fark edilir.",
      jobs: "Cihazlara verdiğiniz işler (komut, kapatma, kurulum…) ve cihazlardan gelen sonuçlar. Bir iş başarısız olduğunda nedenine buradan bakılır.",
      diagnose: "Cihazların düzenli bakım denetimlerinin sonuçları. Hangi cihazda ne sorun bulunduğu ve sonradan düzelip düzelmediği görülsün diye tutulur.",
      backups: "Ankamon'un kendi verilerinin yedekleri. Bu bilgisayar bozulursa ya da bir şey yanlışlıkla silinirse eski duruma dönmek içindir.",
      screenshots: "Cihazların ekranından elle çekilen görüntüler. Bir durumu belgelemek ve sonradan yeniden bakabilmek için tutulur.",
      chat: "Cihazın başındaki kişilerle yapılan yazışmalar. Daha önce ne konuşulduğuna dönüp bakabilmek için tutulur.",
      movements: "Loglardan ayıklanan önemli olaylar: kim oturum açtı, USB takıldı mı, cihaz ne zaman kapandı. Loglar süresi dolup silinse de cihazın geçmişi burada kalır.",
      ntfy: "Telefona gönderilen uyarıların kaydı. Bir uyarının gidip gitmediği ve ne zaman gittiği buradan anlaşılır."
    },
    BACKUP_GROUP: { full: "tam yedekler", config: "yapılandırma yedekleri", grafana: "Grafana yedekleri", files: "dosya yedekleri",
      pre: "güncelleme öncesi yedekler", home: "ev dizini yedekleri", other: "diğer dosyalar" },
    /** İndirilebilen türler (BackupStatsApi NAME). */
    BACKUP_EXPORT: ["full", "config", "grafana", "files", "pre"],
    /** Yedek noktası nasıl alındı (yedek_noktasi.py KAYNAKLAR). */
    BACKUP_SOURCE: { plan: "planlı", elle: "elle alındı", "geri-donus": "geri dönmeden önce" },

    /**
     * Sekme tanımları, sayfadaki sırasıyla (bkz. page.DiskUsage). Her tanımın `mode`'u sekmenin
     * anahtarıdır (Shell OPEN_PAGE {diskUsage: mode}, Genel bakış kartları, Özet dilimleri) ve
     * `size()`'ı Özet sekmesi için o veri türünün diskteki toplam boyutunu döner.
     */
    specs() {
      return [
        this.__logSpec("system", "İstemci logları", "istemci log kaydı"),
        this.__logSpec("command", "Komut logları", "komut log kaydı"),
        this.__logQueueSpec(),
        this.__metricSpec(),
        this.__jobSpec(),
        this.__diagnoseSpec(),
        this.__backupSpec(),
        this.__shotSpec(),
        this.__chatSpec(),
        this.__scopedSpec("movements", "Oturum hareketleri", "oturum hareketi", "/storage/session-activity", "Olay sayısı"),
        this.__scopedSpec("ntfy", "ntfy bildirimleri", "bildirim kaydı", "/storage/ntfy", "Bildirim sayısı", "Kural")
      ].concat(ankamon.ext.Extensions.diskUsageSpecs()); // eklentilerin verisi (bkz. Extensions.addDiskUsageTab)
    },

    /** size(): uç noktanın "total.bytes" alanı + /data disk bilgisi (yükleme yapılmadan, Özet için). */
    __sizer(url, params) {
      return async () => {
        const data = await ankamon.io.Api.get(url, params);
        return { bytes: Number(data.total && data.total.bytes) || 0, disk: data.disk || null };
      };
    },

    /** Sekmenin son yüklemesindeki disk bilgisini saklayan ortak durum satırı. */
    __info(spec, data, text) {
      spec.disk = data.disk;
      const F = ankamon.util.Format;
      const disk = data.disk && data.disk.total != null && data.disk.free != null
        ? ` · Disk (/data): toplam ${F.bytes(data.disk.total)}, boş ${F.bytes(data.disk.free)}`
        : "";
      return text + disk;
    },

    __withDisk(spec) {
      spec.lastDisk = () => spec.disk;
      return spec;
    },

    __scopeColumns(countLabel) {
      return [
        { id: "name", label: "Cihaz", choices: true },
        { id: "n", label: countLabel, width: 120 },
        { id: "first", label: "İlk kayıt", width: 160 },
        { id: "last", label: "Son kayıt", width: 160 },
        { id: "size", label: "Tahmini boyut (~)", width: 140 }
      ];
    },

    __size(bytes, estimated) {
      return (estimated ? "~" : "") + ankamon.util.Format.bytes(bytes);
    },

    /** Sistem / komut logları: cihaz başına (+ eşleşmeyen + tümü), /api/logs/stats. */
    __logSpec(type, label, noun) {
      const F = ankamon.util.Format;
      const spec = this.__withDisk({
        mode: type, label, noun, size: this.__sizer("/logs/stats", { type }),
        columns: this.__scopeColumns("Kayıt sayısı"),
        load: async () => {
          const data = await ankamon.io.Api.get("/logs/stats", { type });
          const rows = [{
            all: true, scope: {}, name: "— Tüm cihazlar —",
            n: data.total.n, first: data.total.first, last: data.total.last, bytes: data.total.bytes, estimated: false
          }];
          if (data.unmatched) {
            rows.push({ scope: { device: "unmatched" }, name: "— Cihazsız / eşleşmeyen —", ...data.unmatched, bytes: data.unmatched.est_bytes, estimated: true });
          }
          data.devices.forEach(b => rows.push({ scope: { device: b.device_id }, ...b, bytes: b.est_bytes, estimated: true }));
          rows.forEach(r => {
            r.deletable = true;
            r.cells = [r.name, r.n, F.dateTime(r.first), F.dateTime(r.last), this.__size(r.bytes, r.estimated)];
          });
          return { rows, info: this.__info(spec, data, `${data.total.n} kayıt, ${F.bytes(data.total.bytes)}`) };
        },
        remove: async row => {
          const search = new URLSearchParams({ type, ...row.scope });
          return (await ankamon.io.Api.del("/logs?" + search.toString())).deleted;
        }
      });
      return spec;
    },

    /** Sensör verileri: cihaz başına ham ölçüm + 5 dk/1 sa özetleri, /api/storage/metrics. */
    __metricSpec() {
      const F = ankamon.util.Format;
      const spec = this.__withDisk({
        mode: "metrics", size: this.__sizer("/storage/metrics"), label: "Sensör verileri", noun: "sensör ölçümü (ham + özet)",
        columns: [
          { id: "name", label: "Cihaz", choices: true },
          { id: "series", label: "Seri", width: 70 },
          { id: "n", label: "Ham ölçüm", width: 110 },
          { id: "agg", label: "Özet (5 dk/1 sa)", width: 130 },
          { id: "first", label: "İlk ölçüm", width: 160 },
          { id: "last", label: "Son ölçüm", width: 160 },
          { id: "size", label: "Tahmini boyut (~)", width: 140 }
        ],
        load: async () => {
          const data = await ankamon.io.Api.get("/storage/metrics");
          const rows = [{ all: true, scope: {}, ...data.total, name: "— Tüm cihazlar —", bytes: data.total.bytes, estimated: false }];
          if (data.unmatched) {
            rows.push({ scope: { device: "unmatched" }, ...data.unmatched, name: "— Cihazsız / eşleşmeyen —", bytes: data.unmatched.est_bytes, estimated: true });
          }
          data.devices.forEach(b => rows.push({ scope: { device: b.device_id }, ...b, bytes: b.est_bytes, estimated: true }));
          rows.forEach(r => {
            r.records = r.n;
            r.n = r.records + r.agg; // onay metni ve silinebilirlik için toplam satır
            r.deletable = true;
            r.cells = [r.name, r.series, r.records, r.agg, F.dateTime(r.first), F.dateTime(r.last), this.__size(r.bytes, r.estimated)];
          });
          return {
            rows,
            info: this.__info(spec, data, `${data.total.n} ham ölçüm + ${data.total.agg} özet, ${F.bytes(data.total.bytes)}`)
          };
        },
        remove: async row => {
          const search = new URLSearchParams(row.scope);
          return (await ankamon.io.Api.del("/storage/metrics?" + search.toString())).deleted;
        }
      });
      return spec;
    },

    /** Ekran görüntüleri: cihaz başına, gerçek dosya boyutu, /api/storage/screenshots. */
    __shotSpec() {
      const F = ankamon.util.Format;
      const spec = this.__withDisk({
        showsScreens: true,   // indirmek kullanıcının KVKK onayını ister (ui.DiskUsageTab; sunucuda StorageExportApi)
        mode: "screenshots", size: this.__sizer("/storage/screenshots"), label: "Ekran görüntüleri", noun: "ekran görüntüsü",
        columns: this.__scopeColumns("Görüntü sayısı").map(c => (c.id === "size" ? { id: "size", label: "Boyut", width: 140 } : c)),
        load: async () => {
          const data = await ankamon.io.Api.get("/storage/screenshots");
          const rows = [{ all: true, scope: { all: "1" }, ...data.total, name: "— Tüm cihazlar —" }];
          data.devices.forEach(b => rows.push({ scope: { name: b.name }, ...b }));
          rows.forEach(r => {
            r.deletable = true;
            r.estimated = false;
            r.n = Number(r.n);
            r.bytes = Number(r.bytes);
            r.cells = [r.name, r.n, F.dateTime(r.first), F.dateTime(r.last), F.bytes(r.bytes)];
          });
          return { rows, info: this.__info(spec, data, `${data.total.n} görüntü, ${F.bytes(data.total.bytes)} (${qx.bom.String.escape(data.dir)})`) };
        },
        remove: async row => (await ankamon.io.Api.del("/storage/screenshots?" + new URLSearchParams(row.scope).toString())).deleted
      });
      return spec;
    },

    /** Ad başına sayılan, orantılı boyutlu tablolar (oturum hareketleri, ntfy): name=<ad> ya da all=1 ile silinir. */
    __scopedSpec(mode, label, noun, url, countLabel, nameLabel) {
      const F = ankamon.util.Format;
      const spec = this.__withDisk({
        mode, size: this.__sizer(url), label, noun,
        columns: this.__scopeColumns(countLabel).map(c => (c.id === "name" && nameLabel ? { id: "name", label: nameLabel, choices: true } : c)),
        load: async () => {
          const data = await ankamon.io.Api.get(url);
          const rows = [{ all: true, scope: { all: "1" }, ...data.total, name: "— Tümü —", estimated: false }];
          data.devices.forEach(b => rows.push({ scope: { name: b.name }, ...b, bytes: b.est_bytes, estimated: true }));
          rows.forEach(r => {
            r.deletable = true;
            r.n = Number(r.n);
            r.cells = [r.name, r.n, F.dateTime(r.first), F.dateTime(r.last), this.__size(r.bytes, r.estimated)];
          });
          return { rows, info: this.__info(spec, data, `${data.total.n} kayıt, ${F.bytes(data.total.bytes)}`) };
        },
        remove: async row => (await ankamon.io.Api.del(url + "?" + new URLSearchParams(row.scope).toString())).deleted
      });
      return spec;
    },

    /** Sohbet geçmişi: cihaz başına ileti, /api/storage/chat. */
    __chatSpec() {
      const F = ankamon.util.Format;
      const spec = this.__withDisk({
        mode: "chat", size: this.__sizer("/storage/chat"), label: "Sohbet geçmişi", noun: "sohbet iletisi",
        columns: this.__scopeColumns("İleti sayısı"),
        load: async () => {
          const data = await ankamon.io.Api.get("/storage/chat");
          const rows = [{ all: true, scope: { all: "1" }, ...data.total, name: "— Tüm cihazlar —", estimated: false }];
          data.devices.forEach(b => rows.push({ scope: { name: b.name }, ...b, bytes: b.est_bytes, estimated: true }));
          rows.forEach(r => {
            r.deletable = true;
            r.n = Number(r.n);
            r.cells = [r.name, r.n, F.dateTime(r.first), F.dateTime(r.last), this.__size(r.bytes, r.estimated)];
          });
          return { rows, info: this.__info(spec, data, `${data.total.n} ileti, ${F.bytes(data.total.bytes)}`) };
        },
        remove: async row => (await ankamon.io.Api.del("/storage/chat?" + new URLSearchParams(row.scope).toString())).deleted
      });
      return spec;
    },

    /** Görev kuyruğu: görev başına (çıktı + olay akışıyla), /api/storage/jobs. Yalnız bitmişler silinir. */
    __jobSpec() {
      const F = ankamon.util.Format;
      const status = ankamon.ui.DiskUsage.JOB_STATUS;
      const spec = this.__withDisk({
        mode: "jobs", size: this.__sizer("/storage/jobs"), label: "Görev kuyruğu", noun: "görev kaydı (cihaz sonuçları ve çıktı akışıyla birlikte)",
        columns: [
          { id: "name", label: "Görev" },
          { id: "type", label: "Tür", width: 90 },
          { id: "status", label: "Durum", width: 100 },
          { id: "targets", label: "Hedef", width: 170 },
          { id: "by", label: "Oluşturan", width: 100 },
          { id: "created", label: "Oluşturma", width: 150 },
          { id: "events", label: "Çıktı satırı", width: 95 },
          { id: "size", label: "Tahmini boyut (~)", width: 130 }
        ],
        load: async () => {
          const data = await ankamon.io.Api.get("/storage/jobs");
          const rows = [{
            all: true, scope: { all: "1" }, name: "— Bitmiş tüm görevler —", n: data.finished.n,
            bytes: data.finished.est_bytes, estimated: true, deletable: true,
            cells: ["— Bitmiş tüm görevler —", "", "", "", "", "", "", this.__size(data.finished.est_bytes, true)]
          }];
          data.jobs.forEach(j => {
            const names = j.target_names.join(", ");
            const targets = j.targets > j.target_names.length ? `${j.targets} cihaz (${names}…)` : names;
            const name = `#${j.id} ${j.title || j.type}`;
            rows.push({
              scope: { ids: String(j.id) }, name, n: 1, bytes: j.est_bytes, estimated: true,
              // Kuyrukta bekleyen/çalışan görev silinemez (runner sonucunu yazacak yer bulamaz).
              deletable: j.deletable,
              cells: [name, j.type, status[j.status] || j.status, targets, j.created_by || "",
                F.dateTime(j.created_at), j.events, this.__size(j.est_bytes, true)]
            });
          });
          return {
            rows,
            info: this.__info(spec, data,
              `${data.total.n} görev (${data.finished.n} bitmiş), ~${F.bytes(data.total.bytes)} — bekleyen/çalışan görevler silinemez; ` +
              "bakım raporları kendi sekmesinde")
          };
        },
        remove: async row => {
          const search = new URLSearchParams(row.scope);
          return (await ankamon.io.Api.del("/storage/jobs?" + search.toString())).deleted;
        }
      });
      return spec;
    },

    /**
     * Bakım raporları (eski adı "Sorun tespiti"): tarama ("diagnose" görevi) başına, /api/storage/diagnose. Görev kuyruğu
     * sekmesi bunları saymaz. Yalnız bitmiş taramalar silinir; silinen cihazlar otomatik zamanlayıcıca
     * (bkz. worker tasks/diagnose_schedule.py) bir sonraki uygun anda yeniden taranır.
     */
    __diagnoseSpec() {
      const F = ankamon.util.Format;
      const status = ankamon.ui.DiskUsage.JOB_STATUS;
      const spec = this.__withDisk({
        mode: "diagnose", size: this.__sizer("/storage/diagnose"), label: "Bakım raporları",
        noun: "bakım raporu (cihaz sonuçlarıyla birlikte; silinen cihazlar otomatik taramada yeniden denetlenir)",
        columns: [
          { id: "name", label: "Tarama" },
          { id: "kind", label: "Başlatan", width: 120 },
          { id: "status", label: "Durum", width: 100 },
          { id: "targets", label: "Cihazlar", width: 220 },
          { id: "created", label: "Tarih", width: 150 },
          { id: "events", label: "Çıktı satırı", width: 95 },
          { id: "size", label: "Tahmini boyut (~)", width: 130 }
        ],
        load: async () => {
          const data = await ankamon.io.Api.get("/storage/diagnose");
          const rows = [{
            all: true, scope: { all: "1" }, name: "— Bitmiş tüm taramalar —", n: data.finished.n,
            bytes: data.finished.est_bytes, estimated: true, deletable: true,
            cells: ["— Bitmiş tüm taramalar —", "", "", "", "", "", this.__size(data.finished.est_bytes, true)]
          }];
          data.jobs.forEach(j => {
            const names = j.target_names.join(", ");
            const targets = j.targets > j.target_names.length ? `${j.targets} cihaz (${names}…)` : names;
            const name = `#${j.id} Bakım raporu`;
            rows.push({
              scope: { ids: String(j.id) }, name, n: 1, bytes: j.est_bytes, estimated: true, deletable: j.deletable,
              cells: [name, j.auto ? "Otomatik" : (j.created_by || "Elle"), status[j.status] || j.status, targets,
                F.dateTime(j.created_at), j.events, this.__size(j.est_bytes, true)]
            });
          });
          return {
            rows,
            info: this.__info(spec, data,
              `${data.total.n} tarama (${data.finished.n} bitmiş), ~${F.bytes(data.total.bytes)} — süren taramalar silinemez`)
          };
        },
        remove: async row => {
          const search = new URLSearchParams(row.scope);
          return (await ankamon.io.Api.del("/storage/diagnose?" + search.toString())).deleted;
        }
      });
      return spec;
    },

    /**
     * Yedekler: /data/backups'taki döküm dosyaları (gerçek boyut), /api/storage/backups. Silme yedek
     * servisine (root) bir istekle yaptırılır — bkz. backend BackupStatsApi.
     */
    __backupSpec() {
      const F = ankamon.util.Format;
      const kinds = ankamon.ui.DiskUsage.BACKUP_KIND;
      const spec = this.__withDisk({
        mode: "backups", size: this.__sizer("/storage/backups"), label: "Yedekler", noun: "yedek dosyası",
        columns: [
          { id: "name", label: "Dosya" },
          { id: "kind", label: "Tür", width: 200, choices: true },
          { id: "point", label: "Yedek noktası", width: 230, choices: true },
          { id: "time", label: "Alınma zamanı", width: 170 },
          { id: "size", label: "Boyut", width: 120 }
        ],
        // Yalnız veritabanı dökümleri ve dosya yedekleri iner (kurtarma parolasıyla kilitli); gerisi kendi ekranından.
        download: row => row.scope && row.downloadable
          ? `/api/storage/export?${new URLSearchParams(Object.assign({ mode: "backups" }, row.scope))}` : null,
        load: async () => {
          const data = await ankamon.io.Api.get("/storage/backups");
          const S = ankamon.ui.DiskUsage;
          const stampOf = name => (/^(?:full|grafana|files|nokta)-([0-9]{8}-[0-9]{6})\./.exec(name) || [])[1];
          const points = new Map((data.points || []).map(p => [p.stamp, p]));
          const pointName = p => `${F.dateTime(p.at)} · ${S.BACKUP_SOURCE[p.source] || p.source}`;
          const exportable = f => S.BACKUP_EXPORT.includes(f.kind);
          // En yeni sağlam yedek noktasının dosyaları silinmez (kullanıcı isteği 2026-12-29): toplu satırların sayısına da girmez.
          const removable = data.files.filter(f => !f.protected);
          const sum = files => files.reduce((total, f) => total + f.bytes, 0);
          const rows = [{
            all: true, scope: { all: "1" }, name: "— Tüm yedekler —", n: removable.length, bytes: sum(removable),
            estimated: false, deletable: true, downloadable: true, cells: ["— Tüm yedekler —", "", "", "", F.bytes(data.total.bytes)]
          }];
          // Yedek noktaları: Sistem ▸ Yedekler'deki yedekler, orada göründükleri gibi (kullanıcı isteği 2026-12-30).
          points.forEach((p, stamp) => {
            const files = data.files.filter(f => stampOf(f.name) === stamp);
            const parts = files.filter(f => f.kind !== "nokta" && f.kind !== "config");
            const free = parts.filter(f => !f.protected);
            const name = `— Yedek noktası ${pointName(p)} (${parts.length} dosya) —` + (free.length ? "" : "  (en yeni sağlam yedek: silinmez)");
            rows.push({
              groupAll: "point:" + stamp, scope: { names: parts.map(f => f.name).join(",") }, name, n: parts.length, bytes: sum(files),
              estimated: false, deletable: free.length > 0, downloadable: true,
              cells: [name, "Yedek noktası", pointName(p), F.dateTime(p.at), F.bytes(sum(files))]
            });
          });
          // Tür grupları: o türün tüm dosyalarını tek satırdan silmek için (sunucu kind= ile o anki
          // dosyaları siler).
          Object.keys(S.BACKUP_GROUP).forEach(kind => {
            const files = data.files.filter(f => f.kind === kind);
            if (!files.length) {
              return;
            }
            const bytes = sum(files);
            const free = files.filter(f => !f.protected);
            const name = `— Tüm ${ankamon.ui.DiskUsage.BACKUP_GROUP[kind]} (${files.length}) —`;
            rows.push({
              groupAll: kind, scope: { kind }, name, n: free.length, bytes: sum(free), estimated: false, deletable: true,
              downloadable: S.BACKUP_EXPORT.includes(kind), cells: [name, kinds[kind], "", F.dateTime(Math.max(...files.map(f => f.mtime))), F.bytes(bytes)]
            });
          });
          const why = { nokta: "dosyaları silinince gider", opened: "süresi dolunca kendiliğinden silinir", home: "şu an alınıyor" };
          data.files.forEach(f => {
            const p = points.get(stampOf(f.name));
            const name = f.job ? `Görev #${f.job}` + (f.by ? ` · ${f.by}` : "") : f.name;
            rows.push({
              group: [f.kind].concat(p ? ["point:" + p.stamp] : []), scope: { names: f.name }, name, n: 1, bytes: f.bytes, estimated: false,
              deletable: !f.protected, downloadable: exportable(f),
              cells: [f.protected ? `${name}  (${why[f.kind] || "en yeni sağlam yedek: silinmez"})` : name, kinds[f.kind] || f.kind,
                p ? pointName(p) : "", F.dateTime(f.mtime), F.bytes(f.bytes)]
            });
          });
          return {
            rows,
            info: this.__info(spec, data,
              `${data.total.n} dosya, ${F.bytes(data.total.bytes)} (${qx.bom.String.escape(data.dir)}; ` +
              `son ${data.days_full} günün yedeği saklanır — Sistem ▸ Yedekler ▸ Ayarlar)`)
          };
        },
        remove: async row => {
          const search = new URLSearchParams(row.scope);
          return (await ankamon.io.Api.del("/storage/backups?" + search.toString())).deleted;
        }
      });
      return spec;
    },

    /**
     * Log kuyruğu: rsyslog'un /data/rsyslog'daki disk kuyruğu (veritabanına henüz yazılamamış loglar)
     * ve açılışta kenara alınmış bozuk kuyruk klasörleri, /api/storage/logqueue. Canlı kuyruk parça
     * parça silinemez (konum dosyası bozulur) — yalnız grup satırıyla bütün olarak silinir.
     */
    __logQueueSpec() {
      const F = ankamon.util.Format;
      const spec = this.__withDisk({
        mode: "queue", size: this.__sizer("/storage/logqueue"), label: "Log kuyruğu", noun: "kuyruk dosyası (içindeki, veritabanına henüz yazılmamış loglar kaybolur)",
        columns: [
          { id: "name", label: "Ad", choices: true },
          { id: "kind", label: "Tür", width: 330 },
          { id: "files", label: "Dosya", width: 70 },
          { id: "time", label: "Son değişiklik", width: 160 },
          { id: "size", label: "Boyut", width: 110 }
        ],
        load: async () => {
          const data = await ankamon.io.Api.get("/storage/logqueue");
          const live = data.live;
          const fileCount = live.files.length + data.quarantine.reduce((sum, q) => sum + q.files, 0);
          const rows = [{
            all: true, scope: { all: "1" }, name: "— Tümü —", n: fileCount, bytes: data.total.bytes,
            estimated: false, deletable: true,
            cells: ["— Tümü —", "Canlı kuyruk + bozuk kuyruk klasörleri", fileCount, "", F.bytes(data.total.bytes)]
          }];
          if (live.files.length) {
            const name = `— Bekleyen canlı kuyruk (${live.files.length} dosya) —`;
            rows.push({
              groupAll: "live", scope: { names: "live" }, name, n: live.files.length, bytes: live.bytes,
              estimated: false, deletable: true,
              cells: [name, "Canlı kuyruk — rsyslog kısa süre durdurulup silinir", live.files.length,
                F.dateTime(live.newest), F.bytes(live.bytes)]
            });
            live.files.forEach(f => rows.push({
              group: "live", name: f.name, n: 1, bytes: f.bytes, estimated: false, deletable: false,
              cells: [f.name, f.name.endsWith(".qi") ? "Kuyruk konum dosyası" : "Kuyruk parçası (yalnız grup olarak silinir)",
                1, F.dateTime(f.mtime), F.bytes(f.bytes)]
            }));
          }
          data.quarantine.forEach(q => rows.push({
            scope: { names: q.name }, name: q.name, n: q.files, bytes: q.bytes, estimated: false, deletable: true,
            cells: [q.name, "Bozuk kuyruk (açılışta kenara alınmış)", q.files, F.dateTime(q.mtime), F.bytes(q.bytes)]
          }));
          const state = live.bytes > 0
            ? `bekleyen kuyruk ${F.bytes(live.bytes)} — büyüyorsa loglar veritabanına ulaşmıyor`
            : "bekleyen kuyruk boş";
          return {
            rows,
            info: this.__info(spec, data, `${qx.bom.String.escape(data.dir)}: ${state}, ${data.quarantine.length} bozuk klasör`)
          };
        },
        remove: async row => {
          const search = new URLSearchParams(row.scope);
          return (await ankamon.io.Api.del("/storage/logqueue?" + search.toString())).deleted;
        }
      });
      return spec;
    }
  }
});
