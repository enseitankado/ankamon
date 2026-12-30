/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Ayarlar ▸ Görünüm'ün üstündeki mod seçimi: Standart (varsayılan) ya da Desktop (masaüstü). Desktop seçiliyken duvar kâğıdı, girişte son
 * düzen ve simgeleri varsayılana döndürme de burada; değişiklikler hemen görünür, hesapta saklanır.
 */
qx.Class.define("ankamon.ui.desktop.Options", {
  extend: qx.ui.container.Composite,

  /** @param user {Map} oturum sahibi */
  construct(user) {
    super(new qx.ui.layout.VBox(12));
    this.__user = user;
    const M = ankamon.ui.desktop.Mode;
    const now = M.isDesktop() ? "desktop" : "standard";
    const row = new qx.ui.container.Composite(new qx.ui.layout.Flow(28, 8));
    const group = new qx.ui.form.RadioGroup();
    M.MODES.forEach(([key, label, text]) => {
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(2)).set({ maxWidth: 430 });
      const radio = new qx.ui.form.RadioButton(label).set({ model: key, font: "bold" });
      radio.setUserData("ankamon.mode", key);
      group.add(radio);
      box.add(radio);
      const hint = new qx.ui.basic.Label(text).set({ rich: true, wrap: true, textColor: "app-muted", paddingLeft: 22, maxWidth: 420, cursor: "pointer" });
      hint.addListener("tap", () => group.setSelection([radio]));
      box.add(hint);
      row.add(box);
    });
    group.setModelSelection([now]);
    this.add(row);
    let busy = false;
    group.addListener("changeSelection", async () => {
      const mode = group.getModelSelection().getItem(0);
      if (busy || !mode || mode === now) {
        return;
      }
      busy = true;
      row.setEnabled(false);
      if (!await M.change(user, mode, "settings") && !this.isDisposed()) {
        group.setModelSelection([now]);
        row.setEnabled(true);
      }
      busy = false;
    });
    if (now === "desktop") {
      this.__addDesktop();
    }
  },

  statics: {
    /** Masaüstüne haber: {wall: true} duvar kâğıdı değişti, {icons: true} simgeler varsayılana dönsün. */
    CHANGED: "ankamon.desktop.options"
  },

  members: {
    __user: null,

    __save(key, value) {
      ankamon.page.Base.savePref(this.__user.accountUser || this.__user, key, value);
    },

    __addDesktop() {
      const L = ankamon.ui.desktop.Look;
      const S = ankamon.ui.desktop.Session;
      const prefs = this.__user.ui_prefs || {};
      const colors = L.colors();
      this.add(new qx.ui.basic.Label("Duvar kâğıdı").set({ font: "bold" }));
      const walls = new qx.ui.container.Composite(new qx.ui.layout.Flow(10, 10));
      const current = L.WALLS.some(([key]) => key === prefs[L.WALL_KEY]) ? prefs[L.WALL_KEY] : L.WALLS[0][0];
      const buttons = L.WALLS.map(([key, name]) => {
        const button = new qx.ui.form.ToggleButton(name).set({ value: key === current, padding: [54, 8, 5, 8], width: 132, center: true });
        button.addListenerOnce("appear", () => {
          const el = document.createElement("div");
          el.style.cssText = `position:absolute;left:6px;right:6px;top:6px;height:46px;border-radius:5px;pointer-events:none;background:${L.wall(key, colors).css}`;
          button.getContentElement().getDomElement().appendChild(el);
        });
        button.addListener("execute", () => {
          buttons.forEach(b => b.setValue(b === button));
          this.__save(L.WALL_KEY, key === L.WALLS[0][0] ? null : key);
          qx.event.message.Bus.dispatchByName(ankamon.ui.desktop.Options.CHANGED, { wall: true });
        });
        walls.add(button);
        return button;
      });
      this.add(walls);
      const line = new qx.ui.container.Composite(new qx.ui.layout.Flow(10, 8).set({ alignY: "middle" }));
      line.add(new qx.ui.basic.Label("Girişte son düzen:").set({ paddingTop: 5 }));
      const box = new qx.ui.form.SelectBox().set({ width: 170 });
      S.RESTORE.forEach(([key, name]) => box.add(new qx.ui.form.ListItem(name, null, key)));
      box.setModelSelection([S.RESTORE.some(([key]) => key === prefs[S.RESTORE_KEY]) ? prefs[S.RESTORE_KEY] : "ask"]);
      box.setToolTipText("Yeniden giriş yaptığınızda önceki oturumda açık pencereler. Öner: sağ altta kısa bir öneri çıkar.");
      box.addListener("changeSelection", e => {
        const key = e.getData()[0].getModel();
        this.__save(S.RESTORE_KEY, key === "ask" ? null : key);
      });
      line.add(box);
      const reset = new qx.ui.form.Button("Simgeleri varsayılana döndür");
      reset.setToolTipText("Gizlenen simgeler geri gelir, eklenenler kalkar, sıra menüdeki gibi olur. Sayfalar ve cihazlar değişmez.");
      reset.addListener("execute", () => {
        qx.event.message.Bus.dispatchByName(ankamon.ui.desktop.Options.CHANGED, { icons: true });
        ankamon.ui.Toast.show("Masaüstü simgeleri varsayılana döndü.");
      });
      line.add(reset);
      this.add(line);
    }
  }
});
