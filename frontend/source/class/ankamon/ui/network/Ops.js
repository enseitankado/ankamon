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
 * Ağ envanteri işlemleri (page.Network ve sol ağaçtaki ağ düğümleri ortak kullanır): cihaz ekle/
 * düzenle penceresi, silme, ağ düğümü sağ menüsü ve tarayıcı durum metni. API: backend NetworkApi.
 */
qx.Class.define("ankamon.ui.network.Ops", {
  type: "static",

  statics: {
    // worker/ankamon/netscan/classify.py adlarıyla aynı (seçim listesi; serbest metin de girilebilir).
    TYPES: [
      "Bilgisayar", "Sunucu", "Akıllı tahta", "Yazıcı", "IP kamera", "Ağ cihazı", "Ağ geçidi / yönlendirici",
      "Kablosuz erişim noktası", "Telefon / tablet", "Apple cihazı", "TV / medya", "Depolama (NAS)",
      "IoT cihazı", "Raspberry Pi", "IP telefon", "Sanal makine", "Ankamon sunucusu"
    ],

    // Sol ağaçtaki ağ listesini tazelemek için (bkz. ui.Shell): payload {networks:[…]}
    NETWORKS_CHANGED: "ankamon.networksChanged",
    // Varlık grupları değişti (sol menüdeki Varlıklar ▸ <grup> düğümleri — bkz. ui.Shell): payload {groups:[…]}
    GROUPS_CHANGED: "ankamon.netDeviceGroupsChanged",
    // Varlık grubu üyelikleri, grupları ya da grup yetkileri sunucuda değişti — bu ya da BAŞKA bir oturumda (göç 083 sayacı;
    // ui.StatusBar __pollStats saniyede bir okur, kullanıcı isteği 2026-12-07). Sol menü (ui.Shell), Varlıklar (page.Network)
    // ve grup listesi (page.Devices) beklemeden tazelenir: kısıtlı kullanıcının grid'ine yetkili olduğu gruba eklenen varlık
    // anında girer, gruptan çıkarılan anında düşer. payload {rev}
    MEMBERSHIP_CHANGED: "ankamon.assetGroupMembershipChanged",
    // Bir varlık çevrim içi/dışı oldu (GET /system/stats assets_online_sig; ui.StatusBar saniyede bir okur, kullanıcı isteği
    // 2026-12-10): sol menüdeki grup düğümlerinin «(çevrim içi/toplam)» sayısı tazelenir (ui.Shell). payload {sig}
    ONLINE_CHANGED: "ankamon.assetOnlineChanged",
    // Sensör verisi gelen cihazlar değişti (GET /system/stats sensors_sig; ui.StatusBar saniyede bir okur, kullanıcı isteği
    // 2026-12-24): sol menüde grubun ve alt grubun «Sensörler» seçeneği sayfa yenilenmeden oluşur/kalkar (ui.Shell). payload {sig}
    SENSORS_CHANGED: "ankamon.assetSensorsChanged",
    // refreshOnMembership: sayfa başına süren tazeleme {again} (WeakMap — sayfa yok edilince kendiliğinden düşer)
    __membershipRefresh: new WeakMap(),

    /**
     * MEMBERSHIP_CHANGED gelince sayfayı tazeler (page.Network, page.Devices): görünmüyorsa iş yok — açılınca zaten tazelenir.
     * Tazeleme sürerken gelen yeni değişiklikler birleştirilir, bittiğinde bir kez daha tazelenir: art arda değişikliklerde
     * («Bütün gruplarından çıkar» grup başına bir istek) eş zamanlı iki tazelemenin eski yanıtı yenisinin üstüne yazılıp
     * çıkarılan varlık birkaç saniye geri gelmesin (2026-12-07 canlı sınamada görüldü).
     * @param page {ankamon.page.Base}
     */
    refreshOnMembership(page) {
      if (!page.isSeeable()) {
        return;
      }
      const running = this.__membershipRefresh.get(page);
      if (running) {
        running.again = true;
        return;
      }
      const state = { again: false };
      this.__membershipRefresh.set(page, state);
      (async () => {
        try {
          do {
            state.again = false;
            await page.refresh();
          } while (state.again && page.isSeeable());
        } finally {
          this.__membershipRefresh.delete(page);
        }
      })();
    },

    // Ağ renkleri (kullanıcı isteği 2026-12-03): Varlıklar ▸ Ağlar menüsündeki ağ simgeleri ile Ekranlar kutucuklarının ve ekran
    // penceresinin alt barındaki ağ arabirimi simgeleri aynı renkte. En çok cihazı olan ağ yeşil, sonrakiler mavi, turuncu,
    // mor… — olumsuz çağrışım yapan kırmızı/sarı yok. Tek kaynak networkColors; kutucuklara colorNetifs ile iner.
    NET_COLORS: ["#3fb950", "#4493f8", "#f0883e", "#a371f7", "#2fb5c4", "#db61a2", "#8f9c3a", "#6e8fd8"],
    // Etkin ama Ankamon'un ağ listesinde olmayan (ya da IP'siz — ör. açık ama bağlı olmayan Wi-Fi) arabirim: nötr açık gri.
    // Eskiden etkin simge hep yeşildi; artık yeşil en kalabalık ağın rengi, karışmasın. Etkin olmayan simge koyu gri kalır.
    NET_UNKNOWN_COLOR: "#c9d1d9",
    // Son okunan ağ listesi (GET /network — page.Network her tazelemede, page.Devices ensureNetworks ile yazar).
    __netCache: null,
    __netCacheAt: 0,
    __netLoading: null,

    /** Ağ kimliği → renk: cihaz sayısı çoktan aza (eşitlikte küçük kimlik önce), NET_COLORS sırasıyla. */
    networkColors(nets) {
      const order = (nets || []).slice().sort((a, b) => (Number(b.devices) || 0) - (Number(a.devices) || 0) || a.id - b.id);
      return new Map(order.map((n, i) => [n.id, this.NET_COLORS[i % this.NET_COLORS.length]]));
    },

    /** Menü maddesinin solundaki renkli ağ simgesi (DeviceOps.menuButton'a simge HTML'i olarak verilir). */
    networkIcon(color) {
      return ankamon.ui.IconSet.svg("wired", 15, `display:inline-block;vertical-align:-3px;color:${color}`);
    },

    rememberNetworks(nets) {
      this.__netCache = nets || [];
      this.__netCacheAt = Date.now();
    },

    /**
     * Ağ listesi 2 dakikadan eskiyse (ya da hiç okunmadıysa) arka planda okur — Ekranlar kutucuklarının renkleri için. Ağ
     * envanterini görme yetkisi (network) olmayan kullanıcıda okunmaz; simgeler eskisi gibi yeşil/gri kalır.
     */
    ensureNetworks(user) {
      if (!user || !(user.is_admin || (user.features || []).includes("network"))) {
        return Promise.resolve(null);
      }
      if (this.__netCache && Date.now() - this.__netCacheAt < 120000) {
        return Promise.resolve(this.__netCache);
      }
      if (!this.__netLoading) {
        this.__netLoading = ankamon.io.Api.get("/network")
          .then(res => {
            this.rememberNetworks(res.networks);
            return res.networks;
          })
          .catch(() => null)
          .finally(() => {
            this.__netLoading = null;
          });
      }
      return this.__netLoading;
    },

    /** "a.b.c.d" ya da "a.b.c.d/nn" adresinin bulunduğu bilinen ağ (en uzun önek); yoksa null. */
    networkOfIp(ip) {
      const num = s => {
        const p = String(s).split("/")[0].split(".").map(Number);
        return p.length === 4 && p.every(x => x >= 0 && x <= 255) ? ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0 : null;
      };
      const addr = num(ip);
      if (addr === null) {
        return null;
      }
      let best = null;
      let bestLen = -1;
      (this.__netCache || []).forEach(net => {
        const [base, len] = String(net.cidr || "").split("/");
        const bits = Number(len);
        const start = num(base);
        if (start === null || !(bits >= 0 && bits <= 32) || bits <= bestLen) {
          return;
        }
        const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
        if (((addr & mask) >>> 0) === ((start & mask) >>> 0)) {
          best = net;
          bestLen = bits;
        }
      });
      return best;
    },

    /**
     * Kutucuğa giden ağ arabirimi bilgisinin (worker executor/netif.py: {ifaces:[{ipv4:[…]}]}) kopyası: IPv4'ü bilinen bir ağda
     * olan arabirime o ağın rengi (color) ve adı (network) eklenir (bkz. screen/index.html Tile.netIcons). Ağ listesi yoksa
     * olduğu gibi döner.
     */
    colorNetifs(netifs) {
      if (!netifs || !this.__netCache || !this.__netCache.length) {
        return netifs;
      }
      const colors = this.networkColors(this.__netCache);
      return Object.assign({}, netifs, {
        ifaces: (netifs.ifaces || []).map(it => {
          const net = (it.ipv4 || []).map(a => this.networkOfIp(a)).find(Boolean);
          if (net) {
            return Object.assign({}, it, { color: colors.get(net.id), network: `${this.networkLabel(net)} (${net.cidr})` });
          }
          return Object.assign({}, it, { color: this.NET_UNKNOWN_COLOR },
            (it.ipv4 || []).length ? { network: "Ankamon'un ağ listesinde yok" } : {});
        })
      });
    },

    /** DHCP alanları (nmap broadcast-dhcp-discover adları) → ipucundaki Türkçe ad; bu sırayla, bilinmeyenler sonda. */
    DHCP_FIELDS: [
      ["IP Offered", "Teklif edilen adres"], ["Router", "Geçit"], ["Domain Name Server", "DNS"], ["Domain Name", "Alan adı"],
      ["Broadcast Address", "Yayın adresi"], ["IP Address Lease Time", "Kira süresi"], ["Renewal Time Value", "Yenileme (T1)"],
      ["Rebinding Time Value", "Yeniden bağlama (T2)"], ["NTP Servers", "NTP"], ["WPAD", "WPAD"], ["TFTP Server Name", "TFTP sunucusu"],
      ["Bootfile Name", "Önyükleme dosyası"]
    ],

    /** "1d02h15m00s" → "1 gün 2 sa 15 dk" (nmap süre biçimi); tanınmazsa olduğu gibi. */
    __dhcpDuration(text) {
      const m = /^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(String(text || "").trim());
      if (!m || !m[0]) {
        return String(text || "");
      }
      const parts = [[m[1], "gün"], [m[2], "sa"], [m[3], "dk"], [m[4], "sn"]].filter(([n]) => n && Number(n) > 0).map(([n, u]) => `${Number(n)} ${u}`);
      return parts.join(" ") || "0 sn";
    },

    /**
     * Varlığa IP ile ulaşılabiliyor mu (kullanıcı isteği 2026-12-25). «Yalnız görünür» varlık (NetworkApi access "visible", göç 135)
     * ARP'de görülür ama sunucunun o blokta adresi yoktur: ping, servis/paylaşım taraması, web arayüzü ve istemci kurma kapalıdır.
     */
    canReach(d) {
      return !!d.ip && !ankamon.ui.network.Ops.visibleOnly(d);
    },

    visibleOnly(d) {
      return d.access === "visible";
    },

    /** «Erişim» değerleri (sütun, Cihaz ayrıntıları). */
    accessText(d) {
      return ankamon.ui.network.Ops.visibleOnly(d) ? "Yalnız görünür" : d.ip ? "IP ile erişilir" : "";
    },

    VISIBLE_ONLY_TIP: "Yalnız görünür varlık: ağda ARP ile görülüyor ama Ankamon'un o adres aralığında adresi olmadığından IP ile " +
      "ulaşılamıyor. Açık/kapalı takibi ve envanter bilgileri kullanılabilir; IP isteyen işlemler kapalıdır.",

    /**
     * Ağın kapsadığı adres aralığı, ilk – son (kullanıcı isteği 2026-12-25): "192.168.16.0/21" → "192.168.16.0 – 192.168.23.255".
     * CIDR çözülemezse boş.
     */
    networkRange(cidr) {
      const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/.exec(String(cidr || "").trim());
      const parts = m ? m.slice(1, 5).map(Number) : [];
      const bits = m ? Number(m[5]) : 33;
      if (!m || bits > 32 || parts.some(x => x > 255)) {
        return "";
      }
      const size = 2 ** (32 - bits);
      const addr = parts.reduce((acc, x) => acc * 256 + x, 0);
      const first = Math.floor(addr / size) * size;
      const text = n => [24, 16, 8, 0].map(shift => Math.floor(n / 2 ** shift) % 256).join(".");
      return size === 1 ? text(first) : `${text(first)} – ${text(first + size - 1)}`;
    },

    /** Arabirim adları doğal sırayla: önce ethN (eth0, eth1, eth2 … eth10 — kullanıcı isteği 2026-12-25), sonra ötekiler. */
    compareIfaces(a, b) {
      const eth = name => {
        const m = /^eth(\d+)/.exec(name || "");
        return m ? Number(m[1]) : Infinity;
      };
      const [x, y] = [eth(a), eth(b)];
      return x !== y ? (x < y ? -1 : 1) : String(a || "").localeCompare(String(b || ""), "tr", { numeric: true });
    },

    sortedIfaces(net) {
      return (net.ifaces || []).slice().sort((a, b) => this.compareIfaces(a, b));
    },

    /** Ağ, sunucunun bir arabiriminin IP/maskesiyle kapsadığı ağ mı; değilse ARP ya da DHCP duyumuyla bulunmuş bloktur. */
    isInterfaceNetwork(net) {
      return !net.source || net.source === "iface";
    },

    /** Arabirim ağları menü sırasıyla: bağlı olanlar önce, arabirim adına göre (compareIfaces), aynı arabirimde ağ adresine göre. */
    sortNetworks(nets) {
      return nets.slice().sort((a, b) => {
        const [x, y] = [this.sortedIfaces(a)[0], this.sortedIfaces(b)[0]];
        return (b.attached ? 1 : 0) - (a.attached ? 1 : 0) || (y ? 1 : 0) - (x ? 1 : 0) || this.compareIfaces(x, y) ||
          String(a.cidr).localeCompare(String(b.cidr), "tr", { numeric: true });
      });
    },

    /**
     * Varlıklar ▸ Ağlar menüsünde ağın ipucu (kullanıcı isteği 2026-12-23): alt alta ve bu sırayla sunucunun bu ağdaki IP adres(ler)i
     * (en üstte — kullanıcı isteği 2026-12-25), ağ adresi, adres aralığı, maske, geçit, varsa DHCP sunucusunun verdiği öteki
     * ayarlar. Kendiliğinden bulunan blokta neyle bulunduğu.
     */
    networkTip(net) {
      const esc = t => qx.bom.String.escape(String(t === null || t === undefined ? "" : t));
      const time = sec => sec ? new Date(sec * 1000).toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "?";
      const prefix = String(net.cidr || "").split("/")[1];
      const range = this.networkRange(net.cidr);
      const lines = [`<b>${esc(this.networkLabel(net))}</b>`];
      if (!net.attached) {
        lines.push("Sunucu bu ağa artık bağlı değil: ağ taranmaz, kayıtlar son bilinen durumlarıyla durur.");
      }
      const ips = (net.local_ips && net.local_ips.length ? net.local_ips : net.local_ip ? [net.local_ip] : []);
      if (ips.length > 1) {
        lines.push("IP adresleri:");
        ips.forEach(ip => lines.push(`&nbsp;&nbsp;• ${esc(ip)}`));
      } else if (ips.length === 1) {
        lines.push(`IP adresi: <b>${esc(ips[0])}</b>`);
      } else {
        lines.push(`IP adresi: — <span style="opacity:.75">(sunucunun bu blokta adresi yok${net.scan_iface ? `; ${esc(net.scan_iface)} üzerinden ARP ile ${net.attached ? "taranıyor" : "taranıyordu"}` : ""})</span>`);
      }
      lines.push(`Ağ adresi: ${esc(net.cidr)}`);
      if (range) {
        lines.push(`Adres aralığı: ${esc(range)}`);
      }
      lines.push(`Maske: ${esc(net.netmask || "—")}${prefix ? ` (/${esc(prefix)})` : ""}`, `Geçit: ${esc(net.gateway || "—")}`);
      const offers = net.dhcp || [];
      if (!offers.length) {
        lines.push(`DHCP: <span style="opacity:.75">son yoklamalarda bu ağa adres dağıtan DHCP sunucusu görülmedi</span>`);
      }
      offers.forEach(o => {
        const opts = o.options || {};
        lines.push(`DHCP sunucusu: <b>${esc(o.server)}</b> <span style="opacity:.75">(${esc(o.iface)}, ${esc(o.cidr)}, son yoklama ${time(o.seen_at)})</span>`);
        const shown = new Set(["Server Identifier", "Subnet Mask", "DHCP Message Type", "Interface"]);
        const durations = new Set(["IP Address Lease Time", "Renewal Time Value", "Rebinding Time Value"]);
        this.DHCP_FIELDS.forEach(([key, label]) => {
          shown.add(key);
          if (opts[key]) {
            lines.push(`&nbsp;&nbsp;${esc(label)}: ${esc(durations.has(key) ? this.__dhcpDuration(opts[key]) : opts[key])}`);
          }
        });
        Object.keys(opts).filter(k => !shown.has(k)).forEach(k => lines.push(`&nbsp;&nbsp;${esc(k)}: ${esc(opts[k])}`));
      });
      if (net.source && net.source !== "iface") {
        lines.push(`<span style="opacity:.8">Kendiliğinden bulundu (${net.source === "dhcp" ? "DHCP" : "pasif ARP"}), ${time(net.discovered_at)}: ${esc(net.evidence)}` +
          `<br>Son kanıt: ${time(net.seen_at)}</span>`);
      } else if ((net.ifaces || []).length) {
        lines.push(`<span style="opacity:.75">Arabirim: ${esc(this.sortedIfaces(net).join(", "))}</span>`);
      }
      // Satırlar kırılmaz (kullanıcı isteği 2026-12-24): uzun DHCP/arabirim satırları ipucunun dar sütununa sığmak için bölünüyordu.
      return `<div style="white-space:nowrap">${lines.join("<br>")}</div>`;
    },

    /** Ağın görünen adı: kullanıcı adı verdiyse o, yoksa CIDR (+ arabirimler). */
    networkLabel(net) {
      return net.name || `${net.cidr}${net.ifaces && net.ifaces.length ? " (" + this.sortedIfaces(net).join(", ") + ")" : ""}`;
    },

    /**
     * Ağın varsayılan adı (kullanıcı ad vermemişse ya da adı varsayılana döndürmüşse): sunucunun o ağa bağlı arabirim(ler)i
     * ("eth0"), arabirim bilinmiyorsa CIDR. Varlıklar'ın Ağ sütunu da bunu yazar (backend NetworkApi::NETWORK_LABEL_SQL ile aynı).
     */
    networkDefaultName(net) {
      return net.ifaces && net.ifaces.length ? net.ifaces.join(", ") : net.cidr;
    },

    /**
     * Ağ adı penceresi (kullanıcı isteği 2026-11-27): kutu boşaltılıp kaydedilirse ya da "Varsayılana dön" ile ad silinir,
     * ağ varsayılan adıyla (arabirim adı) anılır. @return {Promise<String|null>} yeni ad ("" = varsayılan), null = vazgeçildi
     */
    networkNamePrompt(net) {
      const esc = qx.bom.String.escape;
      const def = this.networkDefaultName(net);
      return new Promise(resolve => {
        const Dialog = ankamon.ui.Dialog;
        const win = Dialog.window("Ağ adı", 440);
        let answer = null;
        win.add(new qx.ui.basic.Label(`<b>${esc(net.cidr)}</b> ağının adı (ör. "Tesis kablolu ağı").<br>` +
          `Varsayılan ad: <b>${esc(def)}</b> — kutuyu boş bırakıp kaydederseniz ağ varsayılan adıyla anılır.`)
          .set({ rich: true, wrap: true }));
        const field = new qx.ui.form.TextField(net.name || "").set({ placeholder: def });
        win.add(field);
        const accept = value => {
          answer = value;
          win.close();
        };
        const save = () => accept(field.getValue() ? field.getValue().trim() : "");
        const reset = new qx.ui.form.Button("Varsayılana dön").set({ enabled: !!net.name,
          toolTipText: `Verilen adı siler; ağ "${def}" olarak anılır` });
        reset.addListener("execute", () => accept(""));
        const cancel = new qx.ui.form.Button("Vazgeç");
        cancel.addListener("execute", () => win.close());
        const ok = new qx.ui.form.Button("Kaydet");
        ok.addListener("execute", save);
        field.addListener("keypress", e => {
          if (e.getKeyIdentifier() === "Enter") {
            save();
          }
        });
        win.addListener("close", () => resolve(answer));
        Dialog.buttons(win, [reset, cancel, ok]);
        win.open();
        win.addListenerOnce("appear", () => {
          field.focus();
          field.selectAllText();
        });
      });
    },

    /**
     * MAC gösterimi — KALICI KURAL (kullanıcı isteği 2026-11-26): Ankamon'un çalıştığı bilgisayarın kendi kartının MAC'i
     * kullanıcıya gösterilirken yanında parantez içinde "Ankamon:<arabirim>" yazar ("08:00:27:62:d1:c7 (Ankamon:eth0)").
     * iface: arabirim adı (NetworkApi host_iface, SettingsApi interfaces name); yoksa MAC olduğu gibi.
     */
    macText(mac, iface) {
      return mac ? (iface ? `${mac} (Ankamon:${iface})` : mac) : "";
    },

    /**
     * Varlık grubunun görünen adı (GET /network/groups satırı): alt grupta «Üst / Alt» (göç 095, yalnız bir düzey); üstü listede
     * yoksa (kullanıcıya görünmüyor — yetki kalıtılmaz) yalnız kendi adı. @param groups {Array} aynı listenin bütün grupları
     */
    groupLabel(group, groups) {
      const parent = group.parent_id ? groups.find(g => g.id === group.parent_id) : null;
      return parent ? `${parent.name} / ${group.name}` : group.name;
    },

    /** Gruplar görünen ada göre (Türkçe sıralama): her kök grubun alt grupları hemen ardında. Yeni dizi döner. */
    sortGroups(groups) {
      return groups.slice().sort((a, b) => this.groupLabel(a, groups).localeCompare(this.groupLabel(b, groups), "tr"));
    },

    /** Cihazın görünen adı: etiket → MAC ↔ takma ad kaydı → bilgisayar adı → cihaz adı → IP → MAC. */
    deviceName(d) {
      return d.label || d.known_alias || d.hostname || d.device_name || d.ip || d.mac;
    },

    /**
     * Tarayıcının anlık durumu (netscan_state.state), araç çubuğunun altındaki satır için.
     * @return {Map} {sweep: rich metin, sweepPct: Number|null (tarama sürmüyorsa null),
     *   service: rich metin, servicePct: Number|null (servis taraması sürmüyorsa null)}
     */
    status(st, now) {
      const esc = v => qx.bom.String.escape(String(v ?? ""));
      const out = { sweep: "", sweepPct: null, service: "", servicePct: null };
      if (!st || !st.phase) {
        out.sweep = "Ağ tarayıcısı henüz başlamadı.";
        return out;
      }
      const left = st.next_at ? Math.max(0, Math.round(st.next_at - now)) : null;
      const load = st.load ? ` (CPU %${Math.round(st.load.cpu)}, boş bellek %${Math.round(st.load.mem_free)})` : "";
      if (st.phase === "sweeping") {
        const p = st.progress || { pct: 0, found: 0, index: 1, count: 1 };
        out.sweep = `${ankamon.ui.JobSpinner.html()} <b>Taranıyor:</b> ${esc(st.current || "")}` + (p.count > 1 ? ` (${p.index}/${p.count})` : "") +
          ` — %${p.pct}`;
        out.sweepPct = p.pct;
      } else if (st.phase === "deferred") {
        out.sweep = `<b>⏸ Makine yoğun, tarama ertelendi</b> — ${esc(st.reason)}` +
          (left !== null ? `; ${left} sn sonra yeniden bakılacak` : "");
      } else {
        out.sweep = `✓ Varlık taraması ${st.last_at ? ankamon.util.Format.ago(Math.round(st.last_at)) : "—"}` +
          (left !== null ? `; sonraki ${left} sn sonra` : "") + `, aralık ${st.interval || "?"} sn${load}`;
      }
      const svc = st.service || {};
      const done = svc.total ? svc.total - svc.pending : 0;
      const segments = [];
      if (svc.phase === "scanning") {
        out.service = `servis taraması: <b>${esc(svc.target)}</b> — ${done}/${svc.total}`;
        out.servicePct = svc.total ? Math.round(100 * done / svc.total) : 0;
      } else if (svc.phase === "deferred" && svc.pending) {
        out.service = `servis taraması bekliyor (${done}/${svc.total}) — ${esc(svc.reason)}`;
      }
      // Paylaşım (SMB) kanalı: ayrı çubuk değil, servis metninin yanında.
      const sh = st.shares || {};
      const shDone = sh.total ? sh.total - sh.pending : 0;
      if (sh.phase === "scanning") {
        segments.push(`paylaşım taraması: <b>${esc(sh.target)}</b> — ${shDone}/${sh.total}`);
      } else if (sh.phase === "deferred" && sh.pending) {
        segments.push(`paylaşım taraması bekliyor (${shDone}/${sh.total})`);
      }
      if (segments.length) {
        out.service = [out.service, ...segments].filter(Boolean).join(" · ");
      }
      return out;
    },

    /**
     * Cihaz ekle (device null) / düzenle penceresi.
     * @param networks {Array} ekleme için ağ seçimi; networkId verilen ağ önseçili
     * @return {Promise<Boolean>} kaydedildiyse true
     */
    edit(device, networks, networkId) {
      return new Promise(resolve => {
        let saved = false;
        const win = ankamon.ui.Dialog.window(device ? "Cihazı düzenle" : "Varlık ekle", 480);   // eski adı «Cihaz ekle» (2026-12-21)
        const form = new ankamon.ui.Form();
        const d = device || {};
        if (!device) {
          form.select("network_id", "Ağ", networks.map(n => ({ value: n.id, label: this.networkLabel(n) })),
            networkId || (networks[0] && networks[0].id));
          form.text("mac", "MAC adresi", "", "ör. 00:1a:2b:3c:4d:5e (cihazın kimliği)");
        } else {
          form.addField("mac_ro", "MAC adresi", new qx.ui.basic.Label(`${this.macText(d.mac, d.host_iface)}${d.vendor ? " — " + d.vendor : ""}`));
        }
        form.text("label", "Takma ad", d.label, "ör. Müdür odası yazıcısı");
        form.text("ip", "IP adresi", d.ip);
        form.text("hostname", "Bilgisayar adı", d.hostname);
        const type = new qx.ui.form.ComboBox().set({ value: d.device_type_manual || "", placeholder: d.type_auto ? `otomatik: ${d.type_auto}` : "otomatik" });
        this.TYPES.forEach(t => type.add(new qx.ui.form.ListItem(t)));
        form.addField("device_type", "Varlık türü", type);
        form.text("model", "Marka / model", d.model_manual, d.model_auto ? `otomatik: ${d.model_auto}` : "ör. HP LaserJet M402dn");
        form.text("notes", "Not", d.notes);
        win.add(form);
        win.add(new qx.ui.basic.Label("Varlık türü ve model boş bırakılırsa tarayıcının tahmini gösterilir.")
          .set({ textColor: "app-muted", rich: true, wrap: true }));

        const cancel = new qx.ui.form.Button("Vazgeç");
        const save = new qx.ui.form.Button("Kaydet");
        cancel.addListener("execute", () => win.close());
        save.addListener("execute", async () => {
          const values = form.values();
          delete values.mac_ro;
          values.device_type = (type.getValue() || "").trim();
          try {
            if (device) {
              await ankamon.io.Api.patch("/network/devices/" + device.id, values);
            } else {
              await ankamon.io.Api.post("/network/devices", values);
            }
            saved = true;
            win.close();
          } catch (e) {
            ankamon.ui.Dialog.error(e);
          }
        });
        win.addListener("close", () => resolve(saved));
        ankamon.ui.Dialog.buttons(win, [cancel, save]);
        win.open();
      });
    },

    /**
     * Web arayüzünü aç (kullanıcı isteği 2026-11-10): sunucu, bu tarayıcının IP'si varlığın ağındaysa doğrudan adresi verir →
     * yeni sekme; değilse vekil çerezini yazar → arayüzü konteynerdeki ters vekil üzerinden (aynı sunucu, DEVPROXY_PORT)
     * büyütülebilir bir pencerede gösterir (bkz. backend Api\DeviceWebProxyApi, docker/rootfs/nginx-devproxy.conf).
     */
    async openWeb(device, port, scheme) {
      let res;
      try {
        res = await ankamon.io.Api.post(`/network/devices/${device.id}/web`, { port, scheme });
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      if (res.direct) {
        // Tıklamadan hemen sonra (yanıt kısa sürer): tarayıcının açılır pencere izni içinde kalır.
        window.open(res.url, "_blank", "noopener");
        return;
      }
      const url = `${window.location.protocol}//${window.location.hostname}:${res.proxy_port}/`;
      const name = this.deviceName(device) || device.ip;
      const root = qx.core.Init.getApplication().getRoot().getBounds() || { width: 1280, height: 800 };
      const win = ankamon.ui.Dialog.window(`Web arayüzü — ${name} (${res.target}, Ankamon üzerinden)`,
        Math.min(1200, root.width - 40), { maximizable: true });
      win.set({ height: Math.min(820, root.height - 40), contentPadding: 0 });
      const note = new qx.ui.basic.Label(
        "Bu tarayıcı varlıkla aynı ağda olmadığından sayfa Ankamon sunucusu üzerinden gösteriliyor.").set({
        textColor: "app-muted", rich: true, wrap: true, padding: [4, 8] });
      win.add(note);
      win.add(new qx.ui.embed.Iframe(url).set({ decorator: null }), { flex: 1 });
      const newTab = new qx.ui.form.Button("Yeni sekmede aç").set({ toolTipText: "Aynı vekil adresini tarayıcı sekmesinde açar" });
      newTab.addListener("execute", () => window.open(url, "_blank", "noopener"));
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [newTab, close]);
      win.open();
    },

    /** @return {Promise<Boolean>} silindiyse true */
    /**
     * Varlıkları Tüm Varlıklar'dan siler. @param groups {Array?} varlık grupları ({id, name, members}) — silinen
     * varlıklar hangi gruplardaysa onlardan da düşeceği onay penceresinde yazılır (gruplar Tüm Varlıklar'dan türer).
     */
    async remove(devices, groups) {
      const esc = v => qx.bom.String.escape(String(v ?? ""));
      const names = devices.slice(0, 12).map(d => esc(this.deviceName(d))).join(", ") + (devices.length > 12 ? " …" : "");
      const ids = new Set(devices.map(d => d.id));
      const hit = (groups || []).map(g => ({ name: g.name, n: g.members.filter(id => ids.has(id)).length })).filter(g => g.n);
      const groupNote = hit.length
        ? "<br><br><b>Şu gruplardan da silinecek:</b> " +
          hit.map(g => `${esc(g.name)}${devices.length > 1 ? ` (${g.n} varlık)` : ""}`).join(", ")
        : "";
      const sure = await ankamon.ui.Dialog.confirm(
        `Seçili <b>${devices.length}</b> cihaz envanterden silinsin mi?<br>${names}${groupNote}<br><br>` +
        "Cihaz ağda yeniden görülürse yeni kayıt olarak tekrar eklenir (takma ad/not ve grup üyeliği kaybolur).", "Sil");
      if (!sure) {
        return false;
      }
      try {
        await ankamon.io.Api.del("/network/devices", { ids: devices.map(d => d.id) });
        return true;
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return false;
      }
    },

    /** «Şimdi tara»: bütün ağlarda varlık taraması, bitince çevrim içi cihazların servis taraması (bkz. NetworkApi::scan).
     * @return {Promise<Boolean>} tarama isteği kabul edildi mi */
    async scanNow() {
      try {
        await ankamon.io.Api.post("/network/scan", { with_services: true });
        return true;
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return false;
      }
    },

    async scanServices(devices) {
      try {
        await ankamon.io.Api.post("/network/scan", { services: devices.map(d => d.id) });
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    async scanShares(devices) {
      try {
        await ankamon.io.Api.post("/network/scan", { shares: devices.map(d => d.id) });
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    /**
     * Sol ağaçtaki ağ düğümünün sağ menüsü (yalnız network.manage).
     * @param onChange {Function} ağ değişince/silinince çağrılır
     */
    networkMenu(net, onChange) {
      const menu = new qx.ui.menu.Menu();
      const item = (label, handler) => {
        const b = new qx.ui.menu.Button(label);
        b.addListener("execute", handler);
        menu.add(b);
      };
      const patch = async body => {
        try {
          await ankamon.io.Api.patch("/network/networks/" + net.id, body);
          onChange();
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        }
      };
      // Ağ başına "Şimdi tara" yok (kullanıcı isteği 2026-11-24): Varlıklar'daki Şimdi tara bütün ağları birlikte tarar.
      // Menüde verilen ad ile varsayılan ad (arabirim adı) birlikte yazar; ad silinince/varsayılana dönülünce
      // ağ varsayılan adıyla anılır (kullanıcı isteği 2026-11-27).
      const def = this.networkDefaultName(net);
      item(net.name ? `✎ Yeniden adlandır… (ad: ${net.name} · varsayılan: ${def})` : `✎ Yeniden adlandır… (varsayılan: ${def})`, async () => {
        const name = await this.networkNamePrompt(net);
        if (name !== null && name !== (net.name || "")) { // null: vazgeçildi; "": varsayılan ad
          patch({ name });
        }
      });
      if (net.name) {
        item(`↺ Varsayılan ada dön (${def})`, () => patch({ name: "" }));
      }
      // Sunucunun bağlı olmadığı ağ zaten taranmaz (netscan/store.py): tarama maddesi yalnız bağlı ağda (kullanıcı isteği 2026-12-27).
      if (net.attached) {
        item(net.scan_enabled ? "⏸ Bu ağı taramayı durdur" : "▸ Bu ağı taramaya başla", () => patch({ scan_enabled: !net.scan_enabled }));
      }
      // Kendiliğinden bulunan blok (pasif ARP / DHCP — kullanıcı isteği 2026-12-23) bağlı görünse de silinebilir.
      const found = net.source && net.source !== "iface";
      if (!net.attached || found) {
        menu.add(new qx.ui.menu.Separator());
        item("✕ Ağı ve cihaz kayıtlarını sil", async () => {
          const sure = await ankamon.ui.Dialog.confirm(
            `<b>${qx.bom.String.escape(this.networkLabel(net))}</b> ağı ve ${net.devices} cihaz kaydı silinsin mi?` +
            (found ? "<br>Bu blok kendiliğinden bulunmuştu; yeniden kanıt görülürse (ARP / DHCP) yeniden eklenir." +
              (net.attached ? " Kalıcı susturmak için silmek yerine «Bu ağı taramayı durdur»u seçin." : "") : ""), "Sil");
          if (sure) {
            try {
              await ankamon.io.Api.del("/network/networks/" + net.id);
              onChange();
            } catch (e) {
              ankamon.ui.Dialog.error(e);
            }
          }
        });
      }
      return menu;
    }
  }
});
