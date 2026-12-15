/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Sistem ▸ Sunucu kabuğu: Ankamon'u çalıştıran ana makineye (konteynerin dışına) tarayıcıdan SSH kabuğu — hata ayıklama için
 * (kullanıcı isteği 2026-12-15). YALNIZ sistem sahibi (ankamon) görür ve ek parola sorulmaz: oturum yeter. Kabuk bu sekmenin içinde
 * açılır; bağlantıyı sunucu kurar (/hostshell/ → webssh; anahtar tarayıcıya hiç gelmez, bkz. HostShellApi, install.sh).
 * Sekme her görününce yeniden bağlanmaz: terminal açıkken sekme değiştirilip dönülünce oturum aynen sürer.
 */
qx.Class.define("ankamon.ui.system.HostShell", {
  extend: ankamon.ui.system.Tab,

  construct(page) {
    super(page, "Sunucu kabuğu");
  },

  members: {
    __frame: null,

    async _load() {
      if (this.__frame) {
        return;
      }
      const c = await ankamon.io.Api.post("/system/host-shell", {}); // kurulu değilse 409 → durum satırında neden yazar
      let size = 15;
      try {
        size = parseInt(localStorage.getItem("ankamon.webshell.fontSize"), 10) || 15;
      } catch (e) {
        // localStorage erişilemiyor — varsayılan
      }
      // Kullanıcı adı yalnız webssh formunu doldurur; gerçek değeri sunucu belirler (webssh-hostshell-patch.py).
      const url = "/hostshell/?hostname=127.0.0.1&port=" + c.port + "&username=" + encodeURIComponent(c.user) +
        "&title=" + encodeURIComponent("Sunucu") + "&fontsize=" + size;
      this.__frame = new qx.ui.embed.Iframe(url);
      this.add(this.__frame, { flex: 1 });
      this._status.setValue("Ana makineye bağlı: kabuktaki işlemler konteynerin değil sunucunun kendisindedir.");
    }
  }
});
