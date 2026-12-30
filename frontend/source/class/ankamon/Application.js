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
 * Ankamon uygulaması: oturum durumuna göre giriş ekranını ya da ana kabuğu gösterir.
 *
 * @asset(ankamon/*)
 *
 * Not: Tango simgeleri (qx/icon/Tango/16/*) kasıtlı olarak paketlenmiyor — bu derlenmiş build'de
 * background-image tabanlı simgelerin URL'si güvenilmez üretiliyordu (bkz. ankamon.ui.Shell.ICON
 * başındaki not); tüm düğüm/menü simgeleri artık metin tabanlı Unicode karakter.
 */
qx.Class.define("ankamon.Application", {
  extend: qx.application.Standalone,

  members: {
    __view: null,

    main() {
      super.main();

      if (qx.core.Environment.get("qx.debug")) {
        qx.log.appender.Native;
      }
      qx.locale.Manager.getInstance().setLocale("tr");
      const iconFont = ankamon.ui.IconFont.install();

      // Kalıcı (modal) bir pencere açıkken qx, kök bileşenin tamamını (üst menü + sol ağaç + o anki
      // sayfa) görünmez bir "blocker" ile örtüp tıklama/klavyeyi engeller (bkz. qx.ui.core.MBlocker,
      // qx.ui.window.Manager.syncWidget → blockContent) — ama varsayılan rengi yoktur (saydam),
      // kullanıcı devre dışı kaldığını GÖRMEDEN farkına varamıyordu. Rengi burada bir kez
      // ayarlamak, tema/pencereden bağımsız tüm modallar için aynı saydam açık gri görünümü verir.
      this.getRoot().set({ blockerColor: "#808080", blockerOpacity: 0.35 });
      // Arayüz pencereden genişse Chrome odaklanan öğeyi göstermek için kök katmanı (overflow: hidden) yatay/dikey kaydırır;
      // kaydırma çubuğu olmadığından geri dönülemez ve sol menü ekran dışında kalır (2026-11-24, Firefox'ta yok). Kök hiç kaymaz.
      this.getRoot().addListenerOnce("appear", () => {
        const el = this.getRoot().getContentElement().getDomElement();
        el.addEventListener("scroll", () => {
          if (el.scrollLeft || el.scrollTop) {
            el.scrollLeft = 0;
            el.scrollTop = 0;
          }
        });
      });
      // Grid'lerde sağ tıklama işaret (✓) değiştirmez, yalnız satırı seçip sağ menüyü açar.
      ankamon.ui.table.RightClickPatch.install();
      // Menü tuşu ve Shift+F10 grid'lerde odaktaki satırın sağ menüsünü açar.
      ankamon.ui.table.MenuKeyPatch.install();
      // Tablo başlığının hücreleri gereksiz yere iki kez kurulmaz (bkz. ui.table.HeaderReusePatch).
      ankamon.ui.table.HeaderReusePatch.install();
      // Listeler tazelenince değişmeyen satır yeniden çizilmez (bkz. ui.table.RowDiffPatch).
      ankamon.ui.table.RowDiffPatch.install();
      // Bütün grid'lerde (eklentiler dahil) sütun düğmesi menüsünde Yazdır / Dışa aktar (bkz. ui.table.GridExport).
      ankamon.ui.table.GridExport.install();
      // Bütün grid'lerde sütun başlığına sağ tıklama: sütunu gizle / soluna gizli sütun göster (bkz. ui.table.HeaderColumnMenu).
      ankamon.ui.table.HeaderColumnMenu.install();
      // İpuçları süreyle kapanmaz, fare hareket edince kapanır.
      ankamon.ui.ToolTipPolicy.install();
      // Tarayıcı hiçbir parola kutusu için "parola kaydedilsin mi?" diye sormaz — giriş formu dahil, ilk parola kutusu
      // kurulmadan önce (bkz. ui.PasswordSavePolicy).
      ankamon.ui.PasswordSavePolicy.install();
      // Parola yazılan her kutuda Caps Lock uyarısı (eklentiler ve iframe'ler dahil — bkz. ui.CapsLockNotice).
      ankamon.ui.CapsLockNotice.install();
      // Terim geçişi (2026-11-12): tarayıcıda saklı "boards" anahtarlı tercihler "devices" adına bir kez taşınır
      // (ör. ankamon.boards.screenView, sütun genişlikleri) — sunucudaki tercihleri göç 053 taşır.
      try {
        Object.keys(localStorage).filter(key => /(^|[.:_])boards?([.:_]|$)/.test(key)).forEach(key => {
          const renamed = key.replace(/(^|[.:_])board(s?)(?=[.:_]|$)/g, "$1device$2");
          if (localStorage.getItem(renamed) === null) {
            localStorage.setItem(renamed, localStorage.getItem(key));
          }
          localStorage.removeItem(key);
        });
      } catch (e) {
        // localStorage erişilemiyor: tercihler varsayılana düşer.
      }
      // Bütün pencerelerin başlığı ince (küçük yazı, az dolgu) — pencereler açılmadan önce kurulmalı.
      ankamon.ui.Dialog.installSlimWindowCaptions();
      // Ön plandaki pencere ESC ile kapanır (kaydedilmemiş değişiklik varsa onayla — bkz. ui.WindowEscClose).
      ankamon.ui.WindowEscClose.install();
      // Klavye odağının halkası, zorlanmış renklerde seçim (bkz. ui.FocusRing).
      ankamon.ui.FocusRing.install();
      // Pencere açılınca ilk odak; sürüklerken Esc eski hâle döndürür (bkz. ui.WindowFocus).
      ankamon.ui.WindowFocus.install();
      // Masaüstü modu (kullanıcı isteği 2026-12-29): pencere yaslama ve çift tık koruması; Standart modda etkisizdir (bkz. ui.desktop.Mode).
      ankamon.ui.desktop.WindowArea.install();
      ankamon.ui.desktop.Shield.install();
      // Bölme çizgileri klavyeyle de çalışır, çift tıkla varsayılan yerine döner (bkz. ui.SplitterKeys).
      ankamon.ui.SplitterKeys.install();
      // Kaydetme düğmesi yanıt gelene dek meşgul: ikinci basış ikinci kayıt oluşturmaz (bkz. ui.BusyButton).
      ankamon.ui.BusyButton.install();
      // Yanlış yere bırakılan dosya, Ctrl+A, yazı alanında sağ tık (bkz. ui.BrowserTraces).
      ankamon.ui.BrowserTraces.install();
      // Boyutlandırılabilir her pencerenin sağ alt köşesinde boyutlandırma tutamağı (bkz. ui.WindowResizeGrip).
      ankamon.ui.WindowResizeGrip.install();
      // Pencere ya da bölme çizgisi sürüklenirken canlı veri ekrana yazılmaz, bırakınca uygulanır (bkz. ui.DragUpdateHold).
      ankamon.ui.DragUpdateHold.install();
      // Pencere, menü ve açılır kutular kısa bir hareketle açılır (bkz. ui.Motion).
      ankamon.ui.Motion.install();
      // Bütün pencereler izlenir: alt çubukta "▣ N pencere" menüsü, Alt+Shift+W listesi, toplu açılış bildirimi.
      ankamon.ui.winfleet.WinFleetTracker.install();

      const boot = document.getElementById("boot");
      if (boot) {
        boot.remove();
      }
      // Açılış sayfasının bekçisi durur: uygulama betiği yüklendi ve başladı (bkz. boot/index.html ankamonServerDown).
      if (window.ankamonBooted) {
        window.ankamonBooted();
      }

      qx.event.message.Bus.subscribe(ankamon.io.Api.UNAUTHORIZED, msg => this.__showLogin(msg.getData()));
      qx.event.message.Bus.subscribe(ankamon.io.Api.USER_CHANGED, msg => this.__onSessionUserChanged(msg.getData()));
      // Oturum kilidi ve ekran zaman aşımı (kullanıcı isteği 2026-11-27): kilit ekranında oturum kapanırsa giriş ekranı.
      ankamon.ui.profile.IdleLock.install(notice => this.__showLogin(notice));
      // Simge yazı tipi ilk çizimden önce hazır olsun (bkz. ui.IconFont).
      iconFont.then(() => this.__start());
    },

    /**
     * Aynı tarayıcının başka sekmesinde farklı kullanıcıyla giriş yapıldı (çerez tarayıcı başına — kullanıcı isteği 2026-12-10):
     * bu sekmenin arayüzü eski kullanıcınındır, istekleri artık yeni kullanıcının adına işlenirdi (bağlı kullanıcılar
     * penceresi bir kullanıcının açık sayfasını/işlerini ötekinin adıyla gösteriyordu). Sunucu bu sekmenin isteklerini 409 ile
     * reddeder; pencereler kapanır, kısa bilgi gösterilir ve sekme çerezin sahibi olarak yeniden yüklenir.
     */
    __onSessionUserChanged(data) {
      ankamon.ui.profile.IdleLock.stop();
      this.__closeAllWindows();
      const who = data && data.username ? `<b>${qx.bom.String.escape(data.username)}</b>` : "başka bir";
      const win = ankamon.ui.Dialog.window("Oturum değişti", 460);
      win.setModal(true);
      win.setUserData("ankamon.keepModal", true);
      win.add(new qx.ui.basic.Label(`Bu tarayıcıda başka bir sekmede ${who} kullanıcısıyla giriş yapıldı. Bir tarayıcıda aynı anda ` +
        "yalnız bir Ankamon kullanıcısının oturumu açık olabilir; bu sekme o oturumla yeniden yüklenecek.<br><br>" +
        "Farklı kullanıcılarla aynı anda çalışmak için ayrı tarayıcı ya da gizli pencere kullanın.").set({ rich: true, wrap: true }));
      const reload = new qx.ui.form.Button("Yeniden yükle");
      reload.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [reload]);
      win.addListener("close", () => ankamon.ui.desktop.Mode.reload());
      win.open();
    },

    async __start() {
      let user = null;
      try {
        ankamon.io.Api.setSessionUser(null);
        user = await ankamon.io.Api.get("/auth/me");
        // Bundan sonraki her istek bu kullanıcının sekmesinden gelir (bkz. Core\Router::rejectSwitchedSessionUser).
        ankamon.io.Api.setSessionUser(user.id);
        // Shell/sayfalar oluşturulmadan önce uygulanır ki ilk çizim doğrudan doğru temayla olsun.
        ankamon.theme.Registry.apply(user.theme);
        ankamon.theme.Registry.remember(user.username, user.theme);
        ankamon.ui.desktop.Mode.start(user);
        // Eklentiler Shell'den ÖNCE başlar: sekme/kanca kayıtları (ör. Bakım sekmesi) sol ağaç kurulurken hazır olsun.
        await ankamon.ext.Extensions.start({ user, app: this });
        this.__show(new ankamon.ui.Shell(user));
        ankamon.ui.profile.IdleLock.start(user);
        // İlk kurulum (kullanıcı isteği 2026-12-09): önce ankamon'un kurulumdaki rastgele parolasını değiştirme sorusu (Profil ▸
        // Parola), o kapanınca cihaz yönetici parolası tanımlı değilse uyarı → Sistem ▸ Ayarlar ▸ Cihaz erişimi. Sırayla: üst üste
        // binmesin. Hata girişi engellemez (uyarılar Genel bakış ▸ Öneriler'de de durur).
        ankamon.ui.profile.InitialPasswordNotice.check(user).catch(() => {})
          .then(() => ankamon.ui.devices.DeviceAdminPasswordNotice.check(user));
      } catch (e) {
        if (!user && e && (e.offline || e.status === 0 || e.status >= 500) && window.ankamonServerDown) {
          // Sunucu yanıt vermiyor ya da hata veriyor (kullanıcı isteği 2026-12-24): boş sayfa / giriş ekranı yerine sorunun ne
          // olduğunu söyleyen, geri sayımla yeniden deneyen kart (boot/index.html); sunucu dönünce sayfa yeniden yüklenir.
          window.ankamonServerDown({ status: e.status || 0, data: e.data || null, path: `${e.method || "GET"} /api${e.path || ""}` });
          return;
        }
        if (!user && e && e.locked) {
          // Sayfa kilitli oturumla açıldı (F5 kilidi kaldırmaz): kilit açılınca arayüz kurulur. Kilit ekranı kullanıcının etkin
          // temasıyla çizilir; bu tarayıcıda bilinmiyorsa varsayılan temayla (tema uygulanmadan ham qooxdoo görünümü kalıyordu).
          ankamon.theme.Registry.apply(ankamon.theme.Registry.remembered(e.locked.username));
          ankamon.ui.profile.IdleLock.bootLocked(e.locked, () => this.__start());
          return;
        }
        if (user) {
          // Oturum geçerli ama arayüz kurulamadı (bir sayfa/eklenti hatası): sessizce giriş ekranına dönmek "parola doğru
          // ama giriş olmuyor" gibi görünüyordu (2026-11-13) — hata en azından tarayıcı konsolunda görünsün.
          console.error("Ankamon arayüzü kurulamadı:", e);
        }
        // Sayfa yeniden yüklenince de (ör. kapatılan oturumda F5) yöneticinin kapattığı söylenir.
        this.__showLogin(e && e.revoked ? { revoked: true, message: e.message } : null);
      }
    },

    /**
     * Giriş ekranı. notice {revoked, message}: oturumu bir yönetici kapattı (kullanıcı isteği 2026-11-26 — parola değişti, hesap
     * devre dışı bırakıldı ya da silindi): açık pencereler (iş, ekran, terminal…) kapanır, neden giriş kartında gösterilir.
     */
    async __showLogin(notice) {
      ankamon.ui.profile.IdleLock.stop();
      ankamon.ui.network.JoinedClientNotices.stop();
      if (this.__view instanceof ankamon.ui.Login) {
        if (notice && notice.revoked) {
          this.__view.setNotice(notice.message);
        }
        return;
      }
      // Oturum kapanınca (Çıkış, kilit ekranından çıkış, zaman aşımı, yöneticinin kapatması) açık pencereler de kapanır
      // (kullanıcı isteği 2026-12-24): önceden yalnız yöneticinin kapattığı oturumda kapanıyor, Çıkış'ta ekranda kalıyordu.
      // Giriş ekranı zaten açıkken gelen 401'de (yanlış parola uyarısı …) dokunulmaz.
      this.__closeAllWindows();
      // Giriş ekranı sistem yöneticisinin (ankamon) seçtiği temayla çizilir (kullanıcı isteği 2026-12-20) — çıkış yapan
      // kullanıcının teması değil. Alınamazsa varsayılan tema; derleme teması (ankamon.theme.Theme) yalnız iskelettir.
      const turn = this.__loginTurn = (this.__loginTurn || 0) + 1;
      let theme = null;
      try {
        theme = (await ankamon.io.Api.get("/login-theme")).theme;
      } catch (e) {
        // sunucuya ulaşılamadı: varsayılan tema
      }
      if (turn !== this.__loginTurn || this.__view instanceof ankamon.ui.Login) {
        return;   // bu sırada giriş ekranı kuruldu (art arda gelen 401'ler)
      }
      ankamon.theme.Registry.apply(theme);
      const login = new ankamon.ui.Login();
      login.addListener("login", () => this.__start());
      this.__show(login);
      if (notice && notice.revoked) {
        login.setNotice(notice.message);
      }
    },

    /**
     * Kökteki bütün qx pencereleri (Shell kapanınca kökte kalıyorlardı) kapatılır ve atılır. "ankamon.surviveLogout" işaretliler kalır:
     * yedeğe dönüş oturumları düşürür, sonucu giriş ekranının üstünde okunur (ui.backup.RestoreProgress).
     */
    __closeAllWindows() {
      this.getRoot().getChildren().filter(w => w instanceof qx.ui.window.Window && !w.getUserData("ankamon.surviveLogout")).forEach(w => {
        try {
          w.close();
        } catch (e) {
          // pencerenin kapanış işleyicisi hata verse de ötekiler kapansın
        }
        if (!w.isDisposed()) {
          w.destroy();
        }
      });
    },

    __show(view) {
      if (this.__view) {
        this.getRoot().remove(this.__view);
        this.__view.dispose();
      }
      if (view instanceof ankamon.ui.Login) {
        ankamon.ui.desktop.Mode.stop(); // kabuk atıldıktan sonra: sıradaki kullanıcının modu __start'ta okunur
      }
      this.__view = view;
      // Kök'ün varsayılan düzeni Basic'tir; "left/top/right/bottom: 0" ile tam kaplama (stretch-anchor)
      // sağlanır. Önceki "{ edge: 0 }" Basic'te geçersizdi — Shell ilk render genişliğinde donuk
      // kalıyor, pencere daralsa/büyüse de hiç küçülüp büyümüyordu (sorumlu bileşen responsive
      // düzenlemesi ne olursa olsun tetiklenmiyordu, çünkü üst kapsayıcı zaten hiç küçülmüyordu).
      this.getRoot().add(view, { left: 0, top: 0, right: 0, bottom: 0 });
    }
  }
});
