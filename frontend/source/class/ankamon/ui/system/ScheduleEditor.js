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
 * Zamanlanmış görev ekleme/düzenleme penceresi (Sistem ▸ Zamanlanmış görevler ▸ Görevler; kullanıcı isteği 2026-11-13).
 * Bölümler: ad · görev (tür + türe göre ayarlar: hazır işlem ve alanları, serbest komut (Linux/Windows/macOS), anomali
 * türleri) · hedef (seçili cihazlar — aranabilir onay kutulu liste — ya da çalışma anında çevrimiçi tüm cihazlar) ·
 * zaman (bir kez / seçili günlerde saatinde / aralıkla). Kaydederken sunucu görevi elle başlatılanla AYNI kurallarla
 * doğrular (SchedulesApi → JobsApi::spec).
 * KALICI KURAL (kullanıcı isteği 2026-12-11): Komut çalıştır'daki BÜTÜN hazır komutlar zamanlanabilir; parametresi olanın
 * alanları burada sorulur (DeviceOps.actionForm ile aynı form). Parola alanları sunucuda şifreli saklanır (göç 102),
 * arayüze geri gelmez ('***' = kayıtlı değer kalsın). Tek istisna sabit komutu olmayan, kendi penceresiyle çalışan işlem
 * (action.json "ui" — Disk editörü). Denetim: worker/tests/test_schedulable_ready_commands.py.
 * Hazır işlem seçicisinde Komut çalıştır'daki bütün hazır komutlar ve eklentilerin hazır komutları (ör. TiHA adımları —
 * ankamon.ext.Extensions.addReadyCommandSource "schedule") görünür (kullanıcı isteği 2026-11-23); zamanlanamayanlar
 * gerekçesiyle soluk.
 */
qx.Class.define("ankamon.ui.system.ScheduleEditor", {
  type: "static",

  statics: {
    /** Pencerenin sol sütunundaki alan etiketlerinin genişliği (px). */
    LABEL_WIDTH: 110,

    DAYS: ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"],

    /**
     * «Yeni görev» penceresindeki Tür → Görev ağacı (kullanıcı isteği 2026-12-12): Tür seçilince o türe bağlı görevler listelenir.
     * Listede olmayan görev türleri: eklentilerinki «Eklenti görevleri», bilinmeyenler «Diğer» altına düşer. «Ankamon (varsayılan)»
     * ayrıca Ankamon'un sistem görevlerini (veritabanı bakımı, rutin yedekler) içerir; bunlar zaten tanımlı olduğundan seçilince
     * yeni görev açılmaz, var olan görevin zamanlaması düzenlenir.
     */
    GROUPS: [
      { id: "commands", label: "Cihaz komutları", types: ["action", "command"] },
      { id: "client", label: "İstemci", types: ["client_install", "client_update", "client_unenroll", "auto_client_enroll",
        "windows_admin_install"] },
      { id: "checks", label: "Denetim ve anomali taraması", types: ["anomaly_scan", "after_hours_scan", "diagnose", "speedtest_run"] },
      { id: "power", label: "Ekran ve güç", types: ["wol", "wake", "sleep", "screen_lock", "screen_unlock", "logout"] },
      { id: "ankamon", label: "Ankamon (varsayılan)",
        types: ["linux_pkg_cache_update", "screen_client_cache_update", "device_tools_update", "sevenzip_cache_update",
          "smart_cache_update", "wol_upkeep"] }
    ],

    /**
     * Yeni görevde seçilemeyen türler, yalnız onları kullanan görev düzenlenirken listede görünür: eski türler (kullanıcı isteği
     * 2026-12-25: kur ve güncelle ayrı hazır komutlar oldu) ve zaten tanımlı olan varsayılan görev (wol_upkeep, göç 146).
     */
    LEGACY: ["auto_client_enroll", "windows_admin_install", "wol_upkeep"],

    /** Ayar istemeyen türlerde /api/jobs gövdesine eklenen sabit parametreler (kullanıcı isteği 2026-12-22). */
    FIXED_PARAMS: {
      auto_client_enroll: { update: true },   // her zaman güncelle kipi (eski sürümle kuruluyu yeniden kurar, güncelse dokunmaz)
      client_unenroll: { all: true }           // sıfır iz: bilinen bütün maddeler + force (Core\ClientUnenrollItems::jobParams)
    },

    /** Türlerin pencerede gösterilen açıklaması (ayar istemeyen türler için). */
    HINTS: {
      client_install: "Seçili cihazlardan henüz yönetilmeyenlere Ankamon istemcisini kurar; zaten yönetilebilenlere dokunmaz. " +
        "Windows'a Windows hesabıyla, Windows'un kendi yönetim kanallarından (dosya paylaşımı, WinRM ya da WMI) kurar; Linux'a " +
        "uzaktan yönetim servisiyle (cihaz onaylı olmalı). Cihaz yönetici hesapları (Ayarlar ▸ Cihaz erişimi) sırayla denenir.",
      client_update: "Seçili cihazlarda istemci eski sürümle kuruluysa güncel istemci ekleme betiğiyle yeniden kurar (bağlantı " +
        "kopmaz); zaten güncel olanlara ve henüz istemci olmayanlara dokunmaz.",
      auto_client_enroll: "Eski birleşik görev: henüz yönetilmeyen cihazlara istemciyi kurar, eski sürümle kurulu olanları " +
        "günceller. Yeni görevlerde «İstemci kur» ve «İstemci güncelle» ayrı ayrı seçilir.",
      windows_admin_install: "Eski görev: artık «İstemci kur» ile aynıdır (Windows'a Windows hesabıyla kurar).",
      client_unenroll: "Seçili cihazlardan istemciyi SIFIR İZ bırakarak kaldırır: bütün Ankamon izleri (ekran izleme, log, " +
        "sensör, hazır tutma, sertifika, bağlantı anahtarı, yönetim hesabı ve servisi) cihazdan silinir, cihaz kaydı ve cihaza " +
        "özel parolası kaldırılır. Cihaza ulaşılamazsa da Ankamon'dan çıkarılır (force). Varlık standart ağ varlığı olarak kalır.",
      diagnose: "Haftalık otomatik uzak bağlantı denetiminin aynısı: sonuç Sağlık ▸ Denetle (denetim raporları) ve Sağlık ▸ Durum'a yansır. Kapalı cihazlar denetlenemez.",
      anomaly_scan: "Seçilen sürekli izleme denetimlerinin cihazda anlık yoklaması: sonuç Sağlık ▸ Denetle'ye yansır.",
      after_hours_scan: "Görev çalıştığı anda açık olan cihazları bulur ve görev sonucuna adlarıyla yazar; bulunanlar Sağlık ▸ " +
        "Rapor'a «Açık kalan cihaz» olarak eklenir. Cihazlara bağlanmaz: ağ taraması, gelen loglar ve Ankamon yoklamasından " +
        "okunur. Mesai bitiminden sonraki bir saate (ör. her gün 19:00) kurun.",
      speedtest_run: "Ankamon sunucusunun internet hızını (her ağ arabiriminde gecikme, indirme ve yükleme) ölçer ve sonucu Ağlar ▸ " +
        "Hız testi ▸ Geçmiş sekmesine ekler. Ölçüm ~15 sn/arabirim sürer ve hattı doldurur; sık aralıklar ağı yorar — saatte bir " +
        "ya da daha seyrek önerilir. Görev cihazlarda değil Ankamon sunucusunda çalışır (hedef seçilmez).",
      wol: "Kapalı cihazları Wake-on-LAN ile açar (cihazın BIOS'unda WoL açık olmalı).",
      wol_upkeep: "Kapalı bilgisayarın Ankamon'dan açılabilmesi için gereken ayarı açık tutar: hedeflerden yalnız o an yönetilebilir " +
        "olanlarda, önce BIOS'ta (yalnız desteklenen modeller), sonra işletim sisteminde. Yeni eklenen cihazda görevin zamanı " +
        "beklenmeden çalışır. BIOS ayarı her modelde önce tek cihazda denenir; orada başarısız olursa o tur başka cihaza yazılmaz. " +
        "Ayarlar ▸ Cihaz erişimi ▸ «Uzaktan açma (WoL)» bu görevi açar ve durdurur.",
      wake: "Güç tasarrufuna girmiş (kararmış) ekranı uyandırır.",
      sleep: "Ekranı DPMS ile kapatır; dokunulunca açılır.",
      logout: "Cihazda açık kullanıcı oturumunu kapatır.",
      screen_lock: "Cihaz ekranını 'Kilidi aç'a dek kilitler (klavye/fare/dokunmatik yakalanır).",
      screen_unlock: "Ekran kilidini açar.",
      linux_pkg_cache_update: "Linux istemci eklerken internete ulaşılamazsa kurulan yönetim servisi ve ethtool paketlerinin " +
        "(bağımlılıklarıyla) Ankamon'daki kopyasını dağıtımların resmi depolarından günceller: Pardus 23/25, " +
        "Debian 12/13, Ubuntu 22.04/24.04, Raspberry Pi OS ve yönetilen Linux cihazlarda görülen diğer sürümler. Her paket depo " +
        "dizinindeki SHA-256 özetiyle doğrulanmadan kullanılmaz; bir depo indirilemezse onun eldeki kopyası aynen kalır. Görev " +
        "cihazlarda değil Ankamon sunucusunda çalışır (hedef seçilmez). Varsayılan olarak 30 günde bir çalışır. Harici araç " +
        "güncellemesi olduğundan yalnız ankamon hesabı görür ve değiştirir.",
      screen_client_cache_update: "Ekranlar sekmesi, Ekranı göster ve Bilgisayarı kullan için cihaza kurulan ekran paylaşım " +
        "programının Ankamon'daki kopyasını günceller: Linux cihazlar için program ve bağımlılıkları (Pardus " +
        "23/25, Debian 12/13, Ubuntu 20.04/22.04/24.04, Raspberry Pi OS ve yönetilen Linux cihazlarda görülen diğer sürümler; " +
        "her paket depo dizinindeki SHA-256 özetiyle doğrulanır), Windows eklentisi etkinse Windows kurulum paketleri. Kurulum " +
        "önce bu kopyayı kullanır; kopya yoksa ya da alınamazsa cihaz internetten indirir. İndirme başarısız olursa eldeki kopya " +
        "aynen kalır. Görev cihazlarda değil Ankamon sunucusunda çalışır (hedef seçilmez). Varsayılan olarak 7 günde bir " +
        "çalışır. Harici araç güncellemesi olduğundan yalnız ankamon hesabı görür ve değiştirir.",
      device_tools_update: "Hazır komutların cihazlara taşıdığı yardımcı araçların (eklentilerin tanımladığı GitHub betikleri " +
        "ve sürüm arşivleri, ör. TiHA, ETA 112) Ankamon'daki kopyalarını GitHub'daki son sürüme günceller; cihaza yalnız " +
        "değişen araç kopyalanır. Kapalı eklentilerin araçları denetlenmez; indirme başarısız olursa eldeki kopya aynen kalır. " +
        "Görev cihazlarda değil Ankamon sunucusunda çalışır (hedef seçilmez). Varsayılan olarak günde bir çalışır. Harici araç " +
        "güncellemesi olduğundan yalnız ankamon hesabı görür ve değiştirir.",
      sevenzip_cache_update: "Hazır komut «Başarım skorunu ölç»ün kullandığı 7-Zip'in Linux (x64, arm64, arm, x86) ve Windows " +
        "ikililerinin Ankamon'daki kopyasını resmi GitHub sürümünden günceller; cihazlar aracı internetten değil Ankamon'dan " +
        "çeker ve SHA-256 özetiyle doğrular. Ölçüm her cihazda aynı sürümle yapıldığından skorlar karşılaştırılabilir kalır. " +
        "İndirme başarısız olursa eldeki kopya aynen kalır. Görev cihazlarda değil Ankamon sunucusunda çalışır (hedef seçilmez). " +
        "Varsayılan olarak 30 günde bir çalışır. Harici araç güncellemesi olduğundan yalnız ankamon hesabı görür ve değiştirir.",
      smart_cache_update: "Hazır komut «Disklerin SMART verisini oku»nun kullandığı smartmontools'un Ankamon'daki kopyasını " +
        "günceller: Linux cihazlar için paket ve bağımlılıkları (dağıtım depolarından; her paket depo dizinindeki SHA-256 " +
        "özetiyle doğrulanır) ve Windows için resmi GitHub sürümünün kurulum paketi. Araç cihazda kurulu değilse komut onu " +
        "internetten değil bu kopyadan kurar; kopya yoksa ya da alınamazsa Linux cihaz kendi depolarını kullanır. İndirme " +
        "başarısız olursa eldeki kopya aynen kalır. Görev cihazlarda değil Ankamon sunucusunda çalışır (hedef seçilmez). " +
        "Varsayılan olarak 30 günde bir çalışır. Harici araç güncellemesi olduğundan yalnız ankamon hesabı görür ve değiştirir."
    },

    /**
     * @param schedule {Map|null} düzenlenecek zamanlama (null: yeni)
     * @param types {Map} tür → ad (SchedulesApi::TYPES). Eklentilerin görev türleri (Core\JobTypes) burada yoktur: formlarını
     *   eklentinin hazır komutu verir (Hazır işlem ▸ eklenti komutu, schedule.form); kayıtlı böyle bir görev "Hazır işlem" altında açılır.
     * @param onSaved {Function} kaydedildikten sonra
     * @param serverTypes {Array?} cihazda değil Ankamon sunucusunda çalışan türler (SchedulesApi::SERVER_TYPES): hedef seçilmez
     * @param extHints {Map?} eklenti türlerinin açıklamaları: tür → metin (SchedulesApi ext_hints ← Core\JobTypes::hints); formu
     *   olmayan eklenti sunucu görevinde (serverTypes'ta) gösterilir.
     * @param extTypes {Map?} eklentilerin zamanlanabilen türleri: tür → ad (SchedulesApi ext_types ← Core\JobTypes::schedulable,
     *   ör. av_scan → "Antivirüs taraması"). Kullanıcı isteği 2026-12-04: "Görev türü" listesinde ayrı seçenek olarak görünürler
     *   (önceden yalnız Hazır işlem listesinin sonundaydı, bulunmuyordu); formu eklentinin hazır komutu verir (schedule.form,
     *   schedule.matches({type})). Eklentinin arayüz tarafı yoksa/pasifse seçenek açıklamayla durur, kaydedilemez.
     * @param readOnly {Boolean?} yalnız göster (kullanıcı isteği 2026-12-10: Zamanlanmış görevler'de yalnız Görür yetkisi ya da
     *   görevin işini yapma yetkisi yok — SchedulesApi editable); Kaydet yok.
     * @param extra {Map?} {systemTasks: sistem görevi satırları (SchedulesApi system_tasks) — «Ankamon (varsayılan)» türünün
     *   görev listesine girer; onEditSystem(task): birini seçip «Zamanlamasını düzenle» denince çağrılır; ntfyReady: Sağlık ▸ Bildirimler'de konu tanımlı (bildirim kutusu açılır)}
     */
    async open(schedule, types, onSaved, serverTypes, extTypes = {}, extHints = {}, readOnly = false, extra = {}) {
      let loaded;
      try {
        // Cihaz listesi ve anomali türleri kullanıcının o ekranlardaki yetkisine bağlı (yalnız Zamanlanmış görevler yetkisi
        // olan kullanıcı): okunamazsa boş liste — pencere yine açılır, sunucu kaydederken işin yetkisini ayrıca denetler.
        loaded = await Promise.all([
          ankamon.io.Api.get("/actions").then(r => r.actions),
          // all: bütün cihaz kayıtları — onsuz yalnız eski Akıllı Tahtalar listesi gelir, hedef listesi boş kalıyordu
          // (kullanıcı isteği 2026-12-20; DevicesApi::index).
          ankamon.io.Api.get("/devices", { all: 1 }).then(r => r.devices).catch(() => []),
          ankamon.io.Api.get("/anomalies", { limit: 1 }).then(r => r.kinds || {}).catch(() => ({})),
          ankamon.ext.Extensions.readyCommands().catch(() => []),
          ankamon.ui.devices.Platforms.load().catch(() => {})
        ]);
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      const actions = loaded[0];
      const devices = loaded[1];
      const kinds = loaded[2];
      const extEntries = loaded[3];
      const esc = qx.bom.String.escape;
      const s = schedule || {};
      const req = s.job_request || {};
      const root = qx.core.Init.getApplication().getRoot().getBounds() || { height: 800 };
      const win = ankamon.ui.Dialog.window(schedule && !schedule.draft ? `Zamanlanmış görev — ${s.name}${readOnly ? " (yalnız görüntüleme)" : ""}`
        : "Yeni zamanlanmış görev", 720,
        { maximizable: true });
      win.set({ contentPadding: 10, height: Math.min(760, root.height - 40) });
      win.getLayout().setSpacing(6);
      const scroll = new qx.ui.container.Scroll();
      const body = new qx.ui.container.Composite(new qx.ui.layout.VBox(6)).set({ paddingRight: 8 });
      scroll.add(body);
      win.add(scroll, { flex: 1 });
      const section = text => body.add(new qx.ui.basic.Label(`<b>${esc(text)}</b>`).set({ rich: true, marginTop: 4 }));
      const row = (label, widget) => {
        const r = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
        r.add(new qx.ui.basic.Label(label).set({ width: this.LABEL_WIDTH }));
        r.add(widget, { flex: 1 });
        body.add(r);
        return r;
      };

      // --- Ad ve görev --------------------------------------------------------------------------------------------
      const name = new qx.ui.form.TextField(s.name || "").set({ placeholder: "ör. Her akşam cihazları kapat", maxLength: 120 });
      if (s.builtin) {
        // Ankamon'un varsayılan görevinin adı değişmez (kullanıcı isteği 2026-12-12; sunucu da yok sayar).
        name.set({ readOnly: true, toolTipText: "Ankamon'un varsayılan görevlerinin adı değiştirilemez." });
      }
      const nameRow = row("Görev adı", name);
      const typeBox = new qx.ui.form.SelectBox();
      // Eklenti türünün formunu veren hazır komut (schedule.matches({type})); yoksa null.
      const extEntryOf = type => extEntries.find(e => e.schedule && e.schedule.matches({ type })) || null;
      const initialType = s.job_type && (types[s.job_type] || extTypes[s.job_type]) ? s.job_type : "action";
      // Tür → Görev (GROUPS): önce türün, sonra o türe bağlı görevin seçimi.
      const systemTasks = extra.systemTasks || [];
      const entries = Object.entries(types).concat(Object.entries(extTypes).filter(([key]) => !types[key]))
        .filter(([key]) => !this.LEGACY.includes(key) || key === s.job_type);
      const groups = [];
      const placed = new Set();
      this.GROUPS.forEach(g => {
        const items = entries.filter(([key]) => g.types.includes(key));
        if (g.id === "ankamon") {
          systemTasks.forEach(t => items.push(["sys:" + t.key, t.name]));
        }
        items.forEach(([key]) => placed.add(key));
        if (items.length) {
          groups.push({ id: g.id, label: g.label, items });
        }
      });
      const leftover = entries.filter(([key]) => !placed.has(key));
      [["ext", "Eklenti görevleri", leftover.filter(([key]) => extTypes[key] && !types[key])],
        ["other", "Diğer", leftover.filter(([key]) => !extTypes[key] || types[key])]].forEach(([id, label, items]) => {
        if (items.length) {
          groups.push({ id, label, items });
        }
      });
      const groupOf = key => (groups.find(g => g.items.some(([k]) => k === key)) || groups[0]).id;
      const groupBox = new qx.ui.form.SelectBox();
      groups.forEach(g => {
        const item = new qx.ui.form.ListItem(g.label, null, g.id);
        groupBox.add(item);
        if (g.id === groupOf(initialType)) {
          groupBox.setSelection([item]);
        }
      });
      row("Tür", groupBox);
      let filling = false; // görev listesi yeniden dolarken seçim olayları işlenmez
      const fillTasks = (groupId, selectKey) => {
        filling = true;
        typeBox.removeAll().forEach(w => w.dispose());
        const group = groups.find(g => g.id === groupId) || groups[0];
        let pick = null;
        group.items.forEach(([key, label]) => {
          const item = new qx.ui.form.ListItem(label, null, key);
          typeBox.add(item);
          if (!pick || key === selectKey) {
            pick = item;
          }
        });
        typeBox.setSelection([pick]);
        filling = false;
      };
      fillTasks(groupOf(initialType), initialType);
      row("Görev", typeBox);
      const typeBody = new qx.ui.container.Composite(new qx.ui.layout.VBox(4)).set({ marginLeft: this.LABEL_WIDTH + 8 });
      // «Hazır komut» satırı öteki alanlarla aynı hizada (etiketi solda) durur: girintili ayar alanının dışında, onun üstünde.
      const typeLead = new qx.ui.container.Composite(new qx.ui.layout.VBox(4));
      body.add(typeLead);
      body.add(typeBody);

      let current = null; // {values(): job isteği gövdesi | null (eksik) }
      const drawType = () => {
        typeBody.removeAll().forEach(w => w.dispose());
        typeLead.removeAll().forEach(w => w.dispose());
        typeLead.exclude();
        const type = typeBox.getSelection()[0].getModel();
        // Eklenti türü (ör. bir eklentinin kendi görevi): "Hazır işlem" altındaki eklenti komutu tanır (schedule.matches).
        const same = type === req.type || (type === "action" && !!req.type && !types[req.type]);
        const sysTask = systemTasks.find(t => "sys:" + t.key === type);
        if (sysTask) {
          // Sistem görevi zaten tanımlıdır: yenisi eklenmez, zamanlaması düzenlenir.
          typeBody.add(new qx.ui.basic.Label(esc((sysTask.detail ? sysTask.detail + ". " : "") + "Bu Ankamon'un varsayılan görevi zaten tanımlı; " +
            "yeniden eklenemez, silinemez. Zamanlamasını değiştirebilir ya da durdurabilirsiniz.")).set({ rich: true, wrap: true, textColor: "app-muted" }));
          const edit = new qx.ui.form.Button("Zamanlamasını düzenle…").set({ allowGrowX: false, padding: [3, 10] });
          edit.addListener("execute", () => {
            win.close();
            extra.onEditSystem && extra.onEditSystem(sysTask);
          });
          typeBody.add(edit);
          current = { values: () => null };
        } else if (type === "action") {
          current = this.__actionBody(typeBody, actions, same ? req : null, extEntries, typeLead);
          typeLead.show();
        } else if (type === "command") {
          current = this.__commandBody(typeBody, same ? req : null);
        } else if (type === "anomaly_scan") {
          current = this.__kindsBody(typeBody, kinds, same ? req : null);
        } else if (type === "after_hours_scan") {
          current = this.__afterHoursBody(typeBody, same ? req : null);
        } else if (extTypes[type] && !types[type]) {
          // Eklentinin görev türü (ör. Antivirüs taraması): alanları eklentinin hazır komutu çizer, gövdeyi o verir.
          const entry = extEntryOf(type);
          if (entry) {
            if (entry.hint) {
              typeBody.add(new qx.ui.basic.Label(esc(String(entry.hint).slice(0, 600))).set({ rich: true, wrap: true, textColor: "app-muted" }));
            }
            const fields = new qx.ui.container.Composite(new qx.ui.layout.VBox());
            typeBody.add(fields);
            const extForm = entry.schedule.form(fields, same ? req : null);
            current = { values: () => extForm.values() };
          } else if ((serverTypes || []).includes(type)) {
            // Eklentinin sunucu görevi (ör. Windows araçlarını haftada bir güncelleme): formu yok, açıklaması sunucudan gelir.
            typeBody.add(new qx.ui.basic.Label(esc(extHints[type] || "")).set({ rich: true, wrap: true, textColor: "app-muted" }));
            current = { values: () => ({ type }) };
          } else {
            typeBody.add(new qx.ui.basic.Label("Bu görev türünü sağlayan eklentinin arayüzü yüklü değil ya da bu işlem için " +
              "yetkiniz yok; görev buradan tanımlanamaz.").set({ rich: true, wrap: true, textColor: "app-warn" }));
            current = { values: () => { ankamon.ui.Dialog.alert("Bu görev türü şu an tanımlanamıyor."); return null; } };
          }
        } else {
          typeBody.add(new qx.ui.basic.Label(esc(this.HINTS[type] || "")).set({ rich: true, wrap: true, textColor: "app-muted" }));
          current = { values: () => Object.assign({ type }, this.FIXED_PARAMS[type] || {}) };
        }
      };
      typeBox.addListener("changeSelection", () => {
        if (!filling) {
          drawType();
        }
      });
      drawType();

      // --- Hedef --------------------------------------------------------------------------------------------------
      const restFrom = body.getChildren().length; // buradan sonrası (hedef, zaman, etkin) sistem görevi seçilince gizlenir
      let saveButton = null;
      section("Hedef");
      const isSystem = () => typeBox.getSelection()[0].getModel().startsWith("sys:");
      const isServer = () => (serverTypes || []).includes(typeBox.getSelection()[0].getModel());
      const serverNote = new qx.ui.basic.Label("Ankamon sunucusu — bu görev cihazlarda değil Ankamon'un kendisinde çalışır.")
        .set({ textColor: "app-muted" });
      body.add(serverNote);
      const targetBox = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
      body.add(targetBox);
      const targetAll = new qx.ui.form.RadioButton("Çalışma anında çevrimiçi olan bütün cihazlar");
      const targetSel = new qx.ui.form.RadioButton("Seçili cihazlar");
      new qx.ui.form.RadioGroup(targetSel, targetAll);
      (s.target_mode === "all_online" ? targetAll : targetSel).setValue(true);
      targetBox.add(targetSel);
      const picker = this.__devicePicker(devices, new Set(s.device_ids || []));
      picker.box.set({ marginLeft: 22 });
      targetBox.add(picker.box);
      targetBox.add(targetAll);
      // Çevrimiçi bütün cihazlarda işletim sistemi seçimi (kullanıcı isteği 2026-12-11): hepsi işaretliyse süzgeç yok.
      const P = ankamon.ui.devices.Platforms;
      const catalog = P.catalog();
      const osBox = new qx.ui.container.Composite(new qx.ui.layout.HBox(12).set({ alignY: "middle" })).set({ marginLeft: 22 });
      osBox.add(new qx.ui.basic.Label("İşletim sistemi:"));
      const chosenOs = s.target_os || [];
      const osChecks = (catalog.family_order || Object.keys(catalog.families || {})).map(family => {
        const check = new qx.ui.form.CheckBox(P.label(family)).set({
          value: !chosenOs.length || chosenOs.includes(family),
          toolTipText: (catalog.families[family] || {}).detail || null
        });
        check.setUserData("family", family);
        osBox.add(check);
        return check;
      });
      targetBox.add(osBox);
      const syncTarget = () => {
        picker.box.setEnabled(targetSel.getValue());
        osBox.setEnabled(targetAll.getValue());
      };
      targetSel.addListener("changeValue", syncTarget);
      syncTarget();

      // --- Zaman --------------------------------------------------------------------------------------------------
      section("Zaman");
      const repeatBox = new qx.ui.form.SelectBox();
      [["weekly", "Seçili günlerde, belirli saatte"], ["once", "Bir kez"], ["interval", "Belirli aralıkla"],
        ["when_online", "Cihaz çevrimiçi olunca (bir kez)"],
        ...(req.action === "hardware-scan" ? [["spread", "Günde bir, gün içine dağıtarak (rastgele sırayla)"]] : [])
      ].forEach(([key, label]) => {
        const item = new qx.ui.form.ListItem(label, null, key);
        repeatBox.add(item);
        if (key === (s.repeat || "weekly")) {
          repeatBox.setSelection([item]);
        }
      });
      row("Yineleme", repeatBox);
      const when = new qx.ui.container.Composite(new qx.ui.layout.VBox(4)).set({ marginLeft: 118 });
      body.add(when);

      const pad = n => String(n).padStart(2, "0");
      const runAt = s.run_at ? new Date(s.run_at * 1000) : null;
      // Bir kez / aralık başlangıcı: tarih + saat.
      const date = new qx.ui.form.DateField().set({ value: runAt || new Date(), width: 140,
        dateFormat: new qx.util.format.DateFormat("dd.MM.yyyy") });
      const timeText = (d, fallback) => (d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : fallback);
      const onceTime = new qx.ui.form.TextField(timeText(runAt, "17:00")).set({ width: 70, placeholder: "SS:DD" });
      const dayTime = new qx.ui.form.TextField(s.time_of_day || "17:00").set({ width: 70, placeholder: "SS:DD" });
      const days = this.DAYS.map((label, i) => new qx.ui.form.CheckBox(label).set({
        value: (s.weekdays && s.weekdays.length ? s.weekdays : [1, 2, 3, 4, 5]).includes(i + 1) }));
      const minutes = s.interval_minutes || 60;
      const hours = new qx.ui.form.Spinner(1, Math.round((s.repeat === "spread" ? minutes : 540) / 60), 24).set({ width: 70 });
      const unitOf = m => (m % 1440 === 0 ? 1440 : m % 60 === 0 ? 60 : 1);
      const every = new qx.ui.form.Spinner(1, minutes / unitOf(minutes), 9999).set({ width: 80 });
      const unit = new qx.ui.form.SelectBox().set({ width: 90 });
      [[1, "dakika"], [60, "saat"], [1440, "gün"]].forEach(([m, label]) => {
        const item = new qx.ui.form.ListItem(label, null, m);
        unit.add(item);
        if (m === unitOf(minutes)) {
          unit.setSelection([item]);
        }
      });
      const line = (...widgets) => {
        const r = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
        widgets.forEach(w => r.add(typeof w === "string" ? new qx.ui.basic.Label(w) : w));
        return r;
      };
      const quick = (label, list) => {
        const b = new qx.ui.form.Button(label).set({ padding: [2, 8] });
        b.addListener("execute", () => days.forEach((c, i) => c.setValue(list.includes(i + 1))));
        return b;
      };
      const drawWhen = () => {
        when.removeAll(); // alanlar yeniden kullanılır (dispose edilmez)
        const repeat = repeatBox.getSelection()[0].getModel();
        targetAll.setEnabled(repeat !== "when_online");
        if (repeat === "once") {
          when.add(line("Tarih", date, "Saat", onceTime));
        } else if (repeat === "when_online") {
          // Saatle değil cihaz durumuyla (göç 061): yalnız "Seçili cihazlar" hedefiyle.
          when.add(new qx.ui.basic.Label("Seçili cihazlardan her biri çevrimiçi (ve uzaktan yönetim bağlantısıyla erişilebilir) olduğunda görev o " +
            "cihazda bir kez çalışır; şu an çevrimiçi olanlarda hemen. Hepsinde çalışınca görev kendiliğinden silinir.")
            .set({ rich: true, wrap: true, textColor: "app-muted" }));
          targetSel.setValue(true);
        } else if (repeat === "spread") {
          when.add(line("Başlangıç", dayTime, "Süre", hours, "saat"));
          when.add(line(...days));
          when.add(new qx.ui.basic.Label("Her cihaz günde bir kez, rastgele sırayla bu süreye yayılarak okunur; o an kapalı cihaz " +
            "gün içinde açılınca okunur.").set({ rich: true, wrap: true, textColor: "app-muted" }));
        } else if (repeat === "weekly") {
          when.add(line("Saat", dayTime));
          when.add(line(...days));
          when.add(line(quick("Her gün", [1, 2, 3, 4, 5, 6, 7]), quick("Hafta içi", [1, 2, 3, 4, 5]), quick("Hafta sonu", [6, 7])));
        } else {
          when.add(line("Her", every, unit));
          when.add(line("İlk çalışma", date, "Saat", onceTime));
          when.add(new qx.ui.basic.Label("İlk çalışma geçmişte kalırsa sonraki çalışmalar ondan aralık adımlarıyla hesaplanır.")
            .set({ textColor: "app-muted", font: "small" }));
        }
      };
      repeatBox.addListener("changeSelection", drawWhen);
      drawWhen();

      // Sunucuda çalışan tür: hedef yok, "Cihaz çevrimiçi olunca" yinelemesi anlamsız (SchedulesApi de reddeder).
      const syncServer = () => {
        const sys = isSystem();
        nameRow.setVisibility(sys ? "excluded" : "visible");
        body.getChildren().slice(restFrom).forEach(w => w.setVisibility(sys ? "excluded" : "visible"));
        if (saveButton) {
          saveButton.setEnabled(!sys);
        }
        const server = isServer();
        serverNote.setVisibility(server ? "visible" : "excluded");
        targetBox.setVisibility(server ? "excluded" : "visible");
        repeatBox.getChildren().forEach(item => item.setEnabled(!server || item.getModel() !== "when_online"));
        if (server && repeatBox.getSelection()[0].getModel() === "when_online") {
          repeatBox.setModelSelection(["interval"]);
        }
      };
      typeBox.addListener("changeSelection", () => {
        if (!filling) {
          syncServer();
        }
      });
      groupBox.addListener("changeSelection", () => {
        fillTasks(groupBox.getSelection()[0].getModel(), null);
        drawType();
        syncServer();
      });
      syncServer();

      const enabled = new qx.ui.form.CheckBox("Etkin (zamanı gelince çalışır)").set({ value: s.enabled !== false, marginTop: 6 });
      body.add(enabled);
      // Görev bitince bildirim (kullanıcı isteği 2026-12-20): Sağlık ▸ Bildirimler'de konu yoksa soluk, nedeni ipucunda.
      const notify = new qx.ui.form.CheckBox("Bitince sonucunu telefona bildir").set({ value: !!s.notify, showToolTipWhenDisabled: true });
      body.add(notify);
      const syncNotify = () => {
        const spread = repeatBox.getSelection()[0].getModel() === "spread";
        notify.set({
          enabled: !!extra.ntfyReady && !spread,
          toolTipText: !extra.ntfyReady ? "Sağlık ▸ Bildirimler'den bir bildirim konusu ayarlayın"
            : spread ? "Gün içine dağıtılan görevin tek bir bitişi olmadığından sonucu bildirilmez"
              : "Görev her bittiğinde sonucu tek satırlık bildirim olarak Sağlık ▸ Bildirimler'deki konuya gönderilir"
        });
      };
      repeatBox.addListener("changeSelection", syncNotify);
      syncNotify();

      const save = new qx.ui.form.Button("Kaydet");
      saveButton = save;
      syncServer();
      save.getChildControl("label").setFont("bold");
      save.addListener("execute", async () => {
        const job = current && current.values();
        if (!job) {
          return; // gövde kendi uyarısını gösterdi
        }
        const repeat = repeatBox.getSelection()[0].getModel();
        const stamp = (d, t) => {
          const m = /^(\d{1,2}):(\d{2})$/.exec((t || "").trim());
          if (!d || !m) {
            return null;
          }
          const x = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(m[1]), Number(m[2]), 0);
          return Math.floor(x.getTime() / 1000);
        };
        const server = isServer();
        const families = osChecks.filter(c => c.getValue()).map(c => c.getUserData("family"));
        if (!server && repeat !== "when_online" && targetAll.getValue() && osChecks.length && !families.length) {
          ankamon.ui.Dialog.alert("En az bir işletim sistemi seçin.");
          return;
        }
        const payload = {
          id: s.id || undefined, name: (name.getValue() || "").trim(), enabled: enabled.getValue(), notify: notify.getValue(), job,
          target_mode: server ? "none" : targetAll.getValue() ? "all_online" : "devices",
          device_ids: server ? [] : [...picker.chosen()], repeat,
          target_os: families.length === osChecks.length ? [] : families
        };
        if (repeat === "once") {
          payload.run_at = stamp(date.getValue(), onceTime.getValue());
        } else if (repeat === "when_online") {
          payload.target_mode = "devices";
        } else if (repeat === "spread") {
          payload.time_of_day = (dayTime.getValue() || "").trim().padStart(5, "0");
          payload.interval_minutes = hours.getValue() * 60;
          payload.weekdays = days.map((c, i) => (c.getValue() ? i + 1 : 0)).filter(Boolean);
        } else if (repeat === "weekly") {
          payload.time_of_day = (dayTime.getValue() || "").trim().padStart(5, "0");
          payload.weekdays = days.map((c, i) => (c.getValue() ? i + 1 : 0)).filter(Boolean);
        } else {
          payload.interval_minutes = every.getValue() * unit.getSelection()[0].getModel();
          payload.run_at = stamp(date.getValue(), onceTime.getValue());
        }
        save.setEnabled(false);
        try {
          await ankamon.io.Api.post("/schedules", payload);
          win.setUserData("saved", true);
          win.close();
          onSaved && onSaved();
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        } finally {
          save.setEnabled(true);
        }
      });
      ankamon.ui.Dialog.buttons(win, readOnly ? [] : [save]);
      if (readOnly) {
        body.setEnabled(false);
      }
      win.setUserData("escDirty", () => false);
      win.open();
      name.focus();
    },

    /**
     * Hazır işlem seçici + işlemin alanları. Eklentilerin hazır komutları ({extEntry}) kendi kategorilerinde; zamanlanabilen
     * eklenti komutu kendi alanlarını çizer ve görev gövdesini kendisi verir (schedule.form), kayıtlı görevi schedule.matches tanır.
     * @param lead {qx.ui.container.Composite} etiketli seçici satırının konduğu yer (box'ın üstünde, girintisiz)
     */
    __actionBody(box, actions, req, extEntries, lead) {
      const esc = qx.bom.String.escape;
      const select = new qx.ui.form.SelectBox();
      const tip = (item, text) => item.set({ enabled: false, toolTipText: text });
      // Bütün hazır komutlar görünür; zamanlanamayanlar gerekçesiyle soluk (sunucu da reddeder — SchedulesApi).
      // Sağda tanımlı olduğu işletim sistemlerinin harfi (L/W/M — Komut çalıştır listesiyle aynı, anlamı ipucunda).
      const P = ankamon.ui.devices.Platforms;
      // Eklenti komutu kendi kategorisinin çekirdek komutlarının ardında (kullanıcı isteği 2026-12-20; Komut çalıştır
      // penceresiyle aynı sıra — kategoriler ilk görüldükleri sırada).
      const groups = new Map();
      const put = (category, item) => (groups.get(category) || groups.set(category, []).get(category)).push(item);
      let chosenItem = null;
      actions.forEach(a => {
        const item = new qx.ui.form.ListItem(`${a.category} — ${a.title}  [${P.letters(a.platforms)}]`, null, a)
          .set({ toolTipText: P.lettersHint(a.platforms) });
        if (a.ui) {
          tip(item, `${a.title} elle kullanılan bir penceredir (çalıştırılacak sabit bir komutu yoktur); zamanlanamaz.`);
        }
        put(a.category, item);
        if (req && req.action === a.id && item.getEnabled()) {
          chosenItem = item;
        }
      });
      extEntries.forEach(e => {
        const item = new qx.ui.form.ListItem(`${e.category || "Eklenti"} — ${e.label}  [${P.letters(e.platforms)}]`, null, { extEntry: e })
          .set({ toolTipText: P.lettersHint(e.platforms) });
        if (!e.schedule) {
          tip(item, "Bu hazır komut zamanlanamaz (yalnız kendi penceresinden çalışır).");
        }
        put(e.category || "Eklenti", item);
        if (req && e.schedule && e.schedule.matches(req)) {
          chosenItem = item;
        }
      });
      const all = [];
      groups.forEach(items => all.push(...items));
      all.forEach(item => select.add(item));
      chosenItem && select.setSelection([chosenItem]);
      // Yeni görevde ya da kayıtlı görev listede yoksa (ör. eklentisi kapatıldı) ilk seçilebilir komut.
      const chosen = select.getSelection()[0];
      if (!req || !chosen || !chosen.getEnabled()) {
        const first = select.getChildren().find(i => i.getEnabled());
        first && select.setSelection([first]);
      }
      // Öteki alanlar gibi solda etiketi var; yanındaki kutu listeyi süzer (kullanıcı isteği 2026-12-20).
      const line = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      line.add(new qx.ui.basic.Label("Hazır komut").set({ width: this.LABEL_WIDTH }));
      line.add(select, { flex: 1 });
      line.add(this.__selectFilter(select, all));
      lead.add(line);
      const desc = new qx.ui.basic.Label("").set({ rich: true, wrap: true, textColor: "app-muted" });
      box.add(desc);
      const fields = new qx.ui.container.Composite(new qx.ui.layout.VBox());
      box.add(fields);
      let form = null;
      let extForm = null; // eklenti komutunun kendi alanları ({values()})
      const draw = () => {
        fields.removeAll().forEach(w => w.dispose());
        form = null;
        extForm = null;
        const a = select.getSelection()[0].getModel();
        if (a.extEntry) {
          desc.setValue(esc(String(a.extEntry.hint || "").slice(0, 600)));
          if (a.extEntry.schedule) {
            extForm = a.extEntry.schedule.form(fields, req && a.extEntry.schedule.matches(req) ? req : null);
          }
          return;
        }
        desc.setValue(esc(a.description || "").slice(0, 600));
        form = ankamon.ui.DeviceOps.actionForm(a);
        if (form) {
          this.__fillForm(form, a, req && req.action === a.id ? req.values || {} : null);
          fields.add(form);
          if (a.params.some(p => p.type === "password")) {
            fields.add(new qx.ui.basic.Label("Parola şifrelenerek saklanır; ekranda, görev kayıtlarında ve çıktıda gösterilmez.")
              .set({ rich: true, wrap: true, textColor: "app-muted", font: "small" }));
          }
        }
      };
      select.addListener("changeSelection", draw);
      draw();
      return {
        values: () => {
          const a = select.getSelection()[0].getModel();
          if (a.extEntry) {
            if (!extForm) {
              ankamon.ui.Dialog.alert("Bu hazır komut zamanlanamaz.");
              return null;
            }
            return extForm.values();
          }
          const values = form ? form.values() : {};
          // Boş bırakılan kayıtlı parola: sunucudaki değer kalsın.
          const stored = req && req.action === a.id ? req.values || {} : {};
          (a.params || []).filter(p => p.type === "password" && !values[p.key] && stored[p.key] === "***")
            .forEach(p => values[p.key] = "***");
          return { type: "action", action: a.id, values };
        }
      };
    },

    /**
     * Açılır listenin süzgeç kutusu: yazılan her sözcüğü içeren seçenekler kalır, liste yazarken açılır; ↓/↑ seçer, Enter/Esc
     * kapatır. Seçili seçenek süzgece uymuyorsa ilk uyan seçilir; hiçbiri uymuyorsa liste ve seçim değişmez.
     * @param select {qx.ui.form.SelectBox}
     * @param all {qx.ui.form.ListItem[]} bütün seçenekler, gösterim sırasıyla
     */
    __selectFilter(select, all) {
      const field = new qx.ui.form.TextField().set({ width: 150, placeholder: "Komutlarda ara…", liveUpdate: true });
      ankamon.ui.table.ActiveFilterTint.attach(field);
      const fold = text => String(text || "").toLocaleLowerCase("tr");
      const apply = () => {
        const words = fold(field.getValue()).split(/\s+/).filter(Boolean);
        const hits = all.filter(item => words.every(w => fold(item.getLabel()).includes(w)));
        const usable = hits.filter(item => item.getEnabled());
        field.setToolTipText(words.length && !usable.length ? "Aramaya uyan hazır komut yok" : `${hits.length} hazır komut`);
        if (!usable.length) {
          return;
        }
        const current = select.getSelection()[0];
        const keep = current && hits.includes(current) ? current : usable[0];
        // Önce seçim, sonra liste: seçili öğe listeden çıkarılırsa qx kendisi başka bir öğe seçer (form boşuna çizilir).
        if (!select.getChildren().includes(keep)) {
          select.add(keep);
        }
        select.setSelection([keep]);
        select.getChildren().slice().filter(item => item !== keep).forEach(item => select.remove(item));
        const at = hits.indexOf(keep);
        hits.slice(0, at).forEach((item, i) => select.addAt(item, i));
        hits.slice(at + 1).forEach(item => select.add(item));
      };
      const step = delta => {
        const items = select.getChildren().filter(item => item.getEnabled());
        const next = items[items.indexOf(select.getSelection()[0]) + delta];
        next && select.setSelection([next]);
      };
      field.addListener("changeValue", () => {
        apply();
        if (field.hasState("focused") && field.getValue()) {
          select.open();
        }
      });
      field.addListener("keydown", e => {
        const key = e.getKeyIdentifier();
        if (key === "Down" || key === "Up") {
          step(key === "Down" ? 1 : -1);
          e.preventDefault();
        } else if (key === "Enter" || (key === "Escape" && select.getChildControl("popup").isVisible())) {
          select.close();
          e.stop(); // Esc pencereyi değil açık listeyi kapatır
        }
      });
      field.addListener("blur", () => qx.event.Timer.once(() => !select.isDisposed() && select.close(), null, 150));
      return field;
    },

    /** Hazır komut formuna kayıtlı değerleri koyar (yeni görevde varsayılanlar kalır). */
    __fillForm(form, action, values) {
      action.params.forEach(p => {
        const field = form.getField(p.key);
        if (p.account_picker) {
          // Komut çalıştır'daki kullanıcı listesi burada açılmaz (görev sonra, belki başka cihazlarda çalışır).
          field.setPlaceholder("Kullanıcı adlarını virgülle ayırarak yazın");
        }
        if (!values || values[p.key] === undefined || p.derive) {
          return;
        }
        if (p.type === "password") {
          if (values[p.key] === "***") {
            field.setPlaceholder("Kayıtlı — değiştirmeyecekseniz boş bırakın");
          }
        } else if (p.type === "select") {
          field.setModelSelection([values[p.key]]);
        } else {
          field.setValue(String(values[p.key]));
        }
      });
    },

    /** Serbest komut: işletim sistemi ailesi başına kutu (boş bırakılan ailedeki cihazlar atlanır). */
    __commandBody(box, req) {
      const prev = (req && req.commands) || (req && req.command ? { linux: req.command } : {});
      const areas = {};
      [["linux", "Linux (bash)"], ["windows", "Windows (PowerShell)"], ["macos", "macOS (bash)"]].forEach(([f, label]) => {
        box.add(new qx.ui.basic.Label(label));
        areas[f] = new qx.ui.form.TextArea(prev[f] || "").set({ font: "app-mono", height: f === "linux" ? 90 : 50 });
        box.add(areas[f]);
      });
      box.add(new qx.ui.basic.Label("Her cihaza kendi işletim sisteminin kutusundaki komut gider; kutusu boş sistemdeki cihazlar atlanır.")
        .set({ textColor: "app-muted", font: "small", rich: true, wrap: true }));
      return {
        values: () => {
          const commands = {};
          Object.entries(areas).forEach(([f, a]) => {
            const t = (a.getValue() || "").trim();
            if (t) {
              commands[f] = t;
            }
          });
          if (!Object.keys(commands).length) {
            ankamon.ui.Dialog.alert("Komut boş.");
            return null;
          }
          return { type: "command", commands };
        }
      };
    },

    /** Mesai dışında açık kalan cihazlar (worker anomaly/after_hours_scan.py): mesai dışının tanımı ve kapsam. */
    __afterHoursBody(box, req) {
      box.add(new qx.ui.basic.Label(qx.bom.String.escape(this.HINTS.after_hours_scan)).set({ rich: true, wrap: true, textColor: "app-muted" }));
      const choice = (title, options, chosen) => {
        box.add(new qx.ui.basic.Label(title).set({ marginTop: 4 }));
        const group = new qx.ui.form.RadioGroup();
        options.forEach(([value, label]) => {
          const radio = new qx.ui.form.RadioButton(label).set({ model: value });
          group.add(radio);
          box.add(radio);
          if (value === chosen) {
            group.setSelection([radio]);
          }
        });
        return () => group.getSelection()[0].getModel();
      };
      const hours = choice("Mesai dışı:", [
        ["facility", "Sistem ▸ Ayarlar ▸ Kuruluş'taki çalışma saatlerine göre"],
        ["always", "Görevin çalıştığı an mesai dışı sayılır"]
      ], (req && req.hours) || "facility");
      const scope = choice("Bakılacak cihazlar:", [
        ["all", "Bütün varlıklar (Ağ ▸ Varlıklar; Ankamon sunucusu hariç)"],
        ["managed", "Yalnız yönetilen cihazlar"]
      ], (req && req.scope) || "all");
      return { values: () => ({ type: "after_hours_scan", hours: hours(), scope: scope() }) };
    },

    /** Anomali taraması: anlık taranabilen sürekli izleme denetimleri. */
    __kindsBody(box, kinds, req) {
      const prev = new Set((req && req.kinds) || []);
      const checks = {};
      const grid = new qx.ui.container.Composite(new qx.ui.layout.Grid(12, 2));
      Object.entries(kinds).filter(entry => entry[1].scan).forEach(([key, k], i) => {
        checks[key] = new qx.ui.form.CheckBox(k.label).set({ value: req ? prev.has(key) : true,
          toolTipText: k.description ? String(k.description).slice(0, 300) : null });
        grid.add(checks[key], { row: Math.floor(i / 2), column: i % 2 });
      });
      box.add(new qx.ui.basic.Label(qx.bom.String.escape(this.HINTS.anomaly_scan)).set({ rich: true, wrap: true, textColor: "app-muted" }));
      box.add(grid);
      return {
        values: () => {
          const chosen = Object.keys(checks).filter(k => checks[k].getValue());
          if (!chosen.length) {
            ankamon.ui.Dialog.alert("En az bir anomali türü seçin.");
            return null;
          }
          return { type: "anomaly_scan", kinds: chosen };
        }
      };
    },

    /** Aranabilir, onay kutulu cihaz listesi. @return {Map} {box, chosen} */
    __devicePicker(devices, initial) {
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(4));
      const top = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
      const search = new qx.ui.form.TextField().set({ placeholder: "Cihaz ara (ad, bilgisayar adı, IP)…", liveUpdate: true });
      // Dolu süzgeç kutusu vurgu tonuna boyanır (kullanıcı isteği 2026-11-26, bkz. ui.table.ActiveFilterTint).
      ankamon.ui.table.ActiveFilterTint.attach(search);
      top.add(search, { flex: 1 });
      const count = new qx.ui.basic.Label("").set({ textColor: "app-muted", minWidth: 70 });
      const btn = (label, fn) => {
        const b = new qx.ui.form.Button(label).set({ padding: [2, 8] });
        b.addListener("execute", fn);
        top.add(b);
      };
      const list = new qx.ui.container.Composite(new qx.ui.layout.VBox(0));
      const scroll = new qx.ui.container.Scroll(list).set({ height: 170 });
      const name = d => d.label || d.hostname || d.ip || `#${d.id}`;
      const sorted = devices.slice().sort((a, b) => name(a).localeCompare(name(b), "tr"));
      const checks = sorted.map(d => {
        const c = new qx.ui.form.CheckBox(`${name(d)}${d.hostname && d.label ? " · " + d.hostname : ""}${d.ip ? " · " + d.ip : ""}` +
          (d.online ? "" : "  (kapalı)")).set({ value: initial.has(d.id) });
        c.setUserData("device", d);
        c.setUserData("text", `${d.label || ""} ${d.hostname || ""} ${d.ip || ""}`.toLocaleLowerCase("tr"));
        c.addListener("changeValue", () => sync());
        list.add(c);
        return c;
      });
      const visible = () => checks.filter(c => c.getVisibility() === "visible");
      const sync = () => count.setValue(`${checks.filter(c => c.getValue()).length} seçili`);
      btn("Görünenleri seç", () => visible().forEach(c => c.setValue(true)));
      btn("Çevrimiçiler", () => visible().forEach(c => c.setValue(!!c.getUserData("device").online)));
      btn("Hiçbiri", () => visible().forEach(c => c.setValue(false)));
      top.add(count);
      search.addListener("changeValue", e => {
        const t = (e.getData() || "").trim().toLocaleLowerCase("tr");
        checks.forEach(c => c.setVisibility(!t || c.getUserData("text").includes(t) ? "visible" : "excluded"));
      });
      box.add(top);
      box.add(scroll);
      sync();
      return { box, chosen: () => new Set(checks.filter(c => c.getValue()).map(c => c.getUserData("device").id)) };
    }
  }
});
