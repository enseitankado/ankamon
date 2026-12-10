/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Gün içi saat ↔ dakika dönüşümü ("08:30" ↔ 510). Ders saatleri (düzenleyicisi ETAP eklentisinde — ankamonext.etap.
 * LessonTimesEditor; veri çekirdekte, /api/lesson-times), Kuruluş ▸ Mesai saatleri (ui.FacilityWorkHoursEditor) ve
 * Oturumlar ▸ Kullanıcılar çizelgesi (ui.sessions.Users) kullanır. Eskiden ui.LessonTimesEditor'ın statikleriydi
 * (kullanıcı isteği 2026-12-10: Ders saatleri ekranı ETAP eklentisine taşındı).
 */
qx.Class.define("ankamon.util.ClockMinutes", {
  type: "static",

  statics: {
    /** "08:30" → 510 (dakika); geçersizse null. */
    minutes(text) {
      const m = /^\s*(\d{1,2}):(\d{1,2})\s*$/.exec(String(text || ""));
      return m && Number(m[1]) <= 23 && Number(m[2]) <= 59 ? Number(m[1]) * 60 + Number(m[2]) : null;
    },

    /** 510 → "08:30" (gün sınırında sarar). */
    hhmm(min) {
      min = ((min % 1440) + 1440) % 1440;
      return String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");
    }
  }
});
