/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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
 * Ekran izlemenin kişisel verilerin korunması (KVKK) bildirimi ve sorumluluk sınırı (kullanıcı isteği 2026-12-01): yazılımın
 * üreticisi veri sorumlusu/veri işleyen değildir; sorumluluk kurumdadır. Ayarlar ▸ Cihaz erişimi ▸ Ekran izleme'nin altında ve
 * Ekranlar ▸ ? yardım penceresinde gösterilir (tek metin).
 */
qx.Class.define("ankamon.ui.devices.EkranIzlemeKvkk", {
  type: "static",

  statics: {
    TITLE: "Ekran izleme — kişisel verilerin korunması (KVKK) ve sorumluluk bildirimi",

    html() {
      return `<p style="margin:4px 0">Ekran görüntüsü, açık oturum, dosya adı ve yazışma gibi içerikler <b>kişisel veri</b> olabilir; öğrencilerin
        ve çocukların verileri ayrıca özen ister. Bu özelliği açmadan ve kullanmadan önce:</p>
        <ul style="margin:4px 0;padding-left:20px">
        <li><b>Veri sorumlusu kurumdur.</b> 6698 sayılı Kişisel Verilerin Korunması Kanunu (KVKK) bakımından veri sorumlusu, Ankamon'u kuran ve
        kullanan kurumdur. Hangi cihazın, kimler tarafından, ne amaçla ve ne kadar süre izleneceğine kurum karar verir.</li>
        <li><b>Aydınlatma ve hukuki sebep.</b> İzlenen kişilerin önceden aydınlatılması (m. 10), geçerli bir işleme şartının bulunması (m. 5, 6) ve
        izlemenin amaçla bağlantılı, sınırlı ve ölçülü olması (m. 4) kurumun yükümlülüğüdür.</li>
        <li><b>Güvenlik ve yetki.</b> Yetkili kullanıcıların belirlenmesi, parolaların korunması, alınan ekran görüntülerinin saklanması, silinmesi
        ve paylaşılmaması (m. 7, 12) kurumun sorumluluğundadır. İlgili kişilerin başvurularını (m. 11) kurum yanıtlar.</li>
        <li><b>Amaç dışı kullanım yasaktır.</b> Gizli ya da kişileri gözetlemeye yönelik kullanım KVKK yanında Türk Ceza Kanunu'na (m. 132–136)
        göre suç oluşturabilir; sorumluluk bunu yapan kişi ve kurumdadır.</li>
        <li><b>Üreticinin konumu.</b> Ankamon kurumun kendi sunucusunda çalışır; ekran görüntüleri ve kayıtlar üreticiye gönderilmez, üreticinin
        kurulu sistemlere ve bu verilere erişimi yoktur. Yazılımın üreticisi ve katkıda bulunanlar bu verilerin <b>veri sorumlusu ya da veri
        işleyeni değildir</b>; izleme kararlarından, aydınlatma yapılmamasından, yetkisiz ya da hukuka aykırı kullanımdan ve bundan doğan zarar,
        idari ya da cezai yaptırımdan, yasanın izin verdiği ölçüde, sorumlu tutulamaz.</li>
        <li><b>Garanti yoktur.</b> Yazılım AGPL-3.0-or-later lisansıyla, herhangi bir garanti verilmeden “olduğu gibi” sunulur (lisans m. 15–16).</li>
        </ul>
        <p style="margin:4px 0">Ekran izlemeyi kullanmak, bu bildirimin okunduğu ve yükümlülüklerin kurumca üstlenildiği anlamına gelir. Bu metin hukuki danışmanlık değildir;
        kurumunuzun hukuk birimine ya da kişisel veri sorumlusuna danışın.</p>`;
    },

    /** Ayarlar sayfası için çerçeveli kutu. */
    box() {
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(4)).set({
        padding: [8, 12], maxWidth: 900, allowGrowX: true,
        decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 6 })
      });
      box.add(new qx.ui.basic.Label(`<b>${this.TITLE}</b>`).set({ rich: true, wrap: true }));
      box.add(new qx.ui.basic.Label(this.html()).set({ rich: true, wrap: true, selectable: true, allowGrowX: true, textColor: "app-muted" }));
      return box;
    }
  }
});
