/* ============================================================
   Macar Depo — program tarafı (Macar Zeka, Talimat, Gübre)
   ------------------------------------------------------------
   * Dükkandaki Macar Depo'yu kendisi bulur (adres ntfy.sh
     üzerinden duyurulur), bir kere şifreyle giriş yapar.
   * Her kayıt ayrı izlenir: bu cihazda değişen kayıtlar depoya
     gider, başka cihazda değişenler buraya gelir.
   * İnternet yokken program normal çalışır; değişiklikler
     bekletilir, bağlantı gelince gönderilir.
   * Aynı adresteki programlar (github.io) girişi paylaşır:
     birine giriş yapınca diğerleri de girmiş olur.
   ============================================================ */
(function () {
  "use strict";
  var KONU = "macar-depo-47a1bf72099271db6343d4e0";
  var DUYURU = "https://ntfy.sh";
  var L_JETON = "macardepo_jeton", L_URL = "macardepo_url", L_AD = "macardepo_ad", L_DEPO = "macardepo_depo";

  var S = null;          // ayarlar (kur ile gelir)
  var D = null;          // eşitleme durumu: { depo, son, taban:{k:özet} }
  var durum = "kapali";  // kapali | araniyor | bagli | cevrimdisi | giris
  var durumYazi = "";
  var itiliyor = false, yeniden = false, itZamani = null;
  var dongu = 0;         // döngü kuşağı (çıkışta eski döngü dursun)
  var ilkEsitleme = false;
  var tazeleBekliyor = false;

  function ls(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k);
      if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v);
    } catch (e) { return null; }
  }
  function uyku(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /* ---------------- özet (hash) ---------------- */
  function ozet(v) {
    var s = JSON.stringify(v === undefined ? null : v), h1 = 0x811c9dc5, h2 = 0x01000193 ^ s.length;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619);
      h2 = Math.imul(h2 ^ c, 2246822519) ^ (h2 >>> 13);
    }
    return (h1 >>> 0).toString(36) + "." + (h2 >>> 0).toString(36);
  }

  /* ---------------- ağ ---------------- */
  function istek(yol, ayar, sure) {
    var url = ls(L_URL);
    if (!url) return Promise.reject(hata("adres", "Depo adresi yok"));
    ayar = ayar || {};
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var zaman = setTimeout(function () { if (ctrl) ctrl.abort(); }, sure || 20000);
    var basliklar = { "Content-Type": "application/json" };
    var j = ls(L_JETON); if (j) basliklar["Authorization"] = "Bearer " + j;
    return fetch(url + yol, { method: ayar.method || "GET", headers: basliklar, body: ayar.body, signal: ctrl ? ctrl.signal : undefined, cache: "no-store" })
      .then(function (r) {
        clearTimeout(zaman);
        return r.json().catch(function () { return {}; }).then(function (g) {
          if (r.status === 401 && g.girisGerekli) throw hata("giris", "Giriş gerekli");
          if (!r.ok) throw hata("sunucu", g.hata || ("HTTP " + r.status));
          return g;
        });
      }, function (e) { clearTimeout(zaman); throw hata("ag", e && e.message || "bağlanılamadı"); });
  }
  function hata(tur, mesaj) { var e = new Error(mesaj); e.tur = tur; return e; }

  // Dükkan bilgisayarının şu anki adresini bul: önce bilinen adres, olmazsa duyuru.
  function adresDene(url) {
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var z = setTimeout(function () { if (ctrl) ctrl.abort(); }, 9000);
    return fetch(url + "/api/saglik", { cache: "no-store", signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { clearTimeout(z); return r.json(); })
      .then(function (g) { if (!g || !g.ok) throw new Error("cevap yok"); return g; }, function (e) { clearTimeout(z); throw e; });
  }
  var YEREL = "http://127.0.0.1:7799";   // dükkan bilgisayarının kendisi: internetsiz de çalışır
  function adresBul() {
    var bilinen = ls(L_URL);
    var p = bilinen ? adresDene(bilinen).then(function (g) { return { url: bilinen, g: g }; }) : Promise.reject();
    if (bilinen !== YEREL) p = p.catch(function () {
      return adresDene(YEREL).then(function (g) { ls(L_URL, YEREL); return { url: YEREL, g: g }; });
    });
    return p.catch(function () {
      return fetch(DUYURU + "/" + KONU + "/json?poll=1&since=all", { cache: "no-store" })
        .then(function (r) { if (!r.ok) throw new Error("duyuru okunamadı"); return r.text(); })
        .then(function (t) {
          var son = null;
          t.split("\n").forEach(function (satir) {
            if (!satir.trim()) return;
            try { var o = JSON.parse(satir); if (o.event === "message" && o.message) { var m = JSON.parse(o.message); if (m && m.url) son = m; } } catch (e) {}
          });
          if (!son) throw hata("bulunamadi", "Depo bulunamadı");
          return adresDene(son.url).then(function (g) { ls(L_URL, son.url); return { url: son.url, g: g }; });
        })
        .catch(function (e) { throw hata("bulunamadi", "Depo bulunamadı. Dükkan bilgisayarı açık ve internete bağlı mı?"); });
    });
  }

  /* ---------------- durum kaydı ---------------- */
  function dAnahtar() { return "macardepo_durum_" + S.uyg; }
  function dOku() {
    try { var d = JSON.parse(ls(dAnahtar()) || "null"); if (d && d.taban) return d; } catch (e) {}
    return null;
  }
  function dYaz() { ls(dAnahtar(), JSON.stringify(D)); }

  /* ---------------- yerel kayıtlar ---------------- */
  function yerel() {
    var ham = S.al(), r = {};
    for (var k in ham) if (Object.prototype.hasOwnProperty.call(ham, k)) r[k] = { v: ham[k], h: ozet(ham[k]) };
    return r;
  }
  function bekleyenler(cur) {
    cur = cur || yerel();
    var l = [];
    for (var k in cur) if (D.taban[k] !== cur[k].h) l.push({ k: k, v: cur[k].v, h: cur[k].h });
    for (var t in D.taban) if (!cur[t]) l.push({ k: t, d: 1 });
    return l;
  }

  // Gelen kayıtları programa işle. Bekleyen (henüz gönderilmemiş) yerel değişiklik varsa o kazanır.
  function isle(gelen, zorla) {
    if (!gelen.length) return 0;
    var cur = yerel(), uygula = [];
    gelen.forEach(function (x) {
      var c = cur[x.k];
      if (x.d) {
        if (!c) { delete D.taban[x.k]; return; }
        if (!zorla && D.taban[x.k] !== c.h) return;          // burada değişmiş, silinmesin
        uygula.push({ k: x.k, sil: true }); delete D.taban[x.k];
        return;
      }
      var h = ozet(x.v);
      if (c && c.h === h) { D.taban[x.k] = h; return; }
      if (c && !zorla && D.taban[x.k] !== undefined && D.taban[x.k] !== c.h) return;   // çakışma: yerel kazanır
      if (c && !zorla && D.taban[x.k] === undefined) return;   // daha önce hiç eşitlenmemiş yerel kayıt
      uygula.push({ k: x.k, v: x.v }); D.taban[x.k] = h;
    });
    if (uygula.length) {
      S.uygula(uygula);
      programaKaydet();
      tazele();
    }
    return uygula.length;
  }

  var kendiKaydim = false;
  function programaKaydet() {
    kendiKaydim = true;
    try { if (S.kaydet) S.kaydet(); } finally { kendiKaydim = false; }
  }

  function tazele() {
    var a = document.activeElement;
    var yaziyor = a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT" || a.isContentEditable) && a.type !== "checkbox" && a.type !== "radio" && a.type !== "button";
    if (yaziyor) {
      if (tazeleBekliyor) return;
      tazeleBekliyor = true;
      a.addEventListener("blur", function () { setTimeout(function () { tazeleBekliyor = false; tazele(); }, 50); }, { once: true });
      return;
    }
    try { if (S.tazele) S.tazele(); } catch (e) { if (window.console) console.warn("Macar Depo tazele", e); }
  }

  /* ---------------- depodan çek ---------------- */
  function cek() {
    return istek("/api/" + S.uyg + "/cek?son=" + (D.son || 0), null, 30000).then(function (g) {
      var n = isle(g.kayitlar || []);
      D.son = Math.max(D.son || 0, g.seq || 0);
      dYaz();
      return n;
    });
  }

  /* ---------------- depoya gönder ---------------- */
  function it() {
    if (!D || !ls(L_JETON) || !ls(L_URL) || ilkEsitleme) return Promise.resolve();
    if (itiliyor) { yeniden = true; return Promise.resolve(); }
    itiliyor = true;
    var l = bekleyenler();
    var parcalar = [];
    for (var i = 0; i < l.length; i += 300) parcalar.push(l.slice(i, i + 300));
    var p = Promise.resolve();
    parcalar.forEach(function (parca) {
      p = p.then(function () {
        return istek("/api/" + S.uyg + "/gonder", { method: "POST", body: JSON.stringify({ degisiklikler: parca.map(function (x) { return x.d ? { k: x.k, d: 1 } : { k: x.k, v: x.v }; }) }) }, 60000)
          .then(function () {
            parca.forEach(function (x) { if (x.d) delete D.taban[x.k]; else D.taban[x.k] = x.h; });
            dYaz();
          });
      });
    });
    return p.then(function () {
      itiliyor = false;
      if (yeniden) { yeniden = false; return it(); }
      if (durum === "bagli") durumGoster("bagli");
    }, function (e) {
      itiliyor = false; yeniden = false;
      ele(e);
    });
  }
  function itZamanla() {
    clearTimeout(itZamani);
    itZamani = setTimeout(function () { it(); durumGoster(durum); }, 350);
  }

  function ele(e) {
    if (e && e.tur === "giris") { cikisYerel(); girisAc("Bu cihazın girişi kaldırılmış. Yeniden giriş yapın."); return; }
    durumGoster("cevrimdisi");
  }

  /* ---------------- ilk eşitleme ---------------- */
  function ilkBaglanti(depoId) {
    ilkEsitleme = true;
    return istek("/api/" + S.uyg + "/cek?son=0", null, 60000).then(function (g) {
      var sunucu = g.kayitlar || [];
      var cur = yerel();
      // Yalnızca bu cihazda olup depoda olmayan kayıt varsa sor; yoksa depodakini al (aynı kayıtlarda depo geçerli).
      var depoda = {}; sunucu.forEach(function (x) { depoda[x.k] = 1; });
      var sadeceBurada = Object.keys(cur).filter(function (k) { return !depoda[k]; }).length;
      D = { depo: depoId, son: 0, taban: {} };
      var sec = Promise.resolve(sunucu.length && sadeceBurada ? "sor" : "birlestir");
      return sec.then(function (s) { return s === "sor" ? ilkSecim(sadeceBurada, sunucu.length) : s; }).then(function (secim) {
        if (secim === "depodaki") {
          try { localStorage.setItem("macardepo_yedek_" + S.uyg, JSON.stringify({ zaman: Date.now(), kayitlar: S.al() })); } catch (e) {}
          var sil = [], var_ = {};
          sunucu.forEach(function (x) { var_[x.k] = 1; });
          Object.keys(cur).forEach(function (k) { if (!var_[k]) sil.push({ k: k, sil: true }); });
          if (sil.length) S.uygula(sil);
        }
        isle(sunucu, true);
        D.son = g.seq || 0;
        dYaz();
        ilkEsitleme = false;
        programaKaydet(); tazele();
        return it();
      });
    }, function (e) { ilkEsitleme = false; throw e; });
  }

  /* ---------------- ana döngü ---------------- */
  function baslat() {
    var kusak = ++dongu;
    var bekleme = 2000;
    (function adim() {
      if (kusak !== dongu) return;
      if (!ls(L_JETON)) { girisAc(); return; }
      if (durum !== "bagli") durumGoster(durum === "cevrimdisi" ? "cevrimdisi" : "araniyor");
      var bagli = ls(L_URL) ? Promise.resolve() : adresBul();
      bagli.then(function () { return istek("/api/ben", null, 15000); })
        .then(function (ben) {
          if (kusak !== dongu) return;
          ls(L_AD, ben.ad);
          if (!D || D.depo !== ben.depo) return ilkBaglanti(ben.depo);
          return cek().then(function () { return it(); });
        })
        .then(function () {
          if (kusak !== dongu) return;
          bekleme = 2000;
          durumGoster("bagli");
          return bekle(kusak);
        })
        .then(function () { if (kusak === dongu) setTimeout(adim, 50); }, function (e) {
          if (kusak !== dongu) return;
          if (e && e.tur === "giris") { cikisYerel(); girisAc("Bu cihazın girişi kaldırılmış. Yeniden giriş yapın."); return; }
          durumGoster("cevrimdisi", e && e.message);
          // Adres değişmiş olabilir: duyurudan yeniden bul.
          if (e && (e.tur === "ag" || e.tur === "adres")) ls(L_URL, null);
          bekleme = Math.min(30000, bekleme * 1.6);
          setTimeout(adim, bekleme);
        });
    })();
  }
  // Depoda yeni bir şey olana kadar bekler (en çok 25 sn), sonra çeker.
  function bekle(kusak) {
    var q = S.uyg + "=" + (D.son || 0);
    return istek("/api/bekle?" + q, null, 40000).then(function (g) {
      if (kusak !== dongu) return;
      if (g.sira && g.sira[S.uyg] > (D.son || 0)) return cek();
    });
  }

  /* ---------------- giriş / çıkış ---------------- */
  function cikisYerel() {
    ls(L_JETON, null);
    dongu++;
    durumGoster("giris");
  }

  function girisYap(ad, sifre) {
    return adresBul().then(function () {
      return istek("/api/giris", { method: "POST", body: JSON.stringify({ ad: ad, sifre: sifre, uyg: S.uyg }) }, 20000);
    }).then(function (g) {
      ls(L_JETON, g.jeton); ls(L_AD, g.ad);
      return g;
    });
  }

  /* ---------------- arayüz ---------------- */
  var stilEklendi = false;
  function stil() {
    if (stilEklendi) return; stilEklendi = true;
    var r = S.renk || "#1f6b3a";
    var css =
      ".mdp-perde{position:fixed;inset:0;z-index:2147482500;background:rgba(15,20,18,.55);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:18px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif}" +
      ".mdp-kart{background:#fff;color:#1c1c1e;border-radius:20px;width:100%;max-width:380px;padding:26px 22px 20px;box-shadow:0 20px 60px rgba(0,0,0,.25)}" +
      ".mdp-kart h2{margin:0 0 4px;font-size:21px;font-weight:700;letter-spacing:-.2px}" +
      ".mdp-kart p{margin:0 0 16px;color:#6b6b70;font-size:14px;line-height:1.45}" +
      ".mdp-kart label{display:block;font-size:13px;font-weight:600;color:#3a3a3c;margin:12px 0 6px}" +
      ".mdp-kart input{width:100%;box-sizing:border-box;font-size:17px;padding:13px 14px;border:1.5px solid #d8d8dc;border-radius:12px;outline:none;background:#fafafa;color:#1c1c1e}" +
      ".mdp-kart input:focus{border-color:" + r + ";background:#fff}" +
      ".mdp-btn{display:block;width:100%;margin-top:18px;padding:14px;border:0;border-radius:12px;background:" + r + ";color:#fff;font-size:17px;font-weight:600;cursor:pointer}" +
      ".mdp-btn:disabled{opacity:.55}" +
      ".mdp-btn.ikinci{background:#eef0ee;color:#1c1c1e;margin-top:10px}" +
      ".mdp-gec{display:block;margin:14px auto 0;background:none;border:0;color:#8a8a8e;font-size:14px;cursor:pointer;text-decoration:underline}" +
      ".mdp-hata{color:#c0392b;font-size:14px;margin-top:12px;min-height:18px}" +
      ".mdp-cip{position:fixed;z-index:2147482000;left:12px;bottom:calc(12px + env(safe-area-inset-bottom));display:flex;align-items:center;gap:7px;padding:7px 12px 7px 10px;border-radius:999px;background:rgba(255,255,255,.92);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);box-shadow:0 2px 10px rgba(0,0,0,.14);font:600 12.5px -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#3a3a3c;cursor:pointer;border:0}" +
      ".mdp-nokta{width:9px;height:9px;border-radius:50%;background:#aeaeb2;flex:none}" +
      ".mdp-cip.bagli .mdp-nokta{background:#2fb35a}.mdp-cip.cevrimdisi .mdp-nokta{background:#e6a23c}.mdp-cip.giris .mdp-nokta{background:#d64545}" +
      ".mdp-cip.araniyor .mdp-nokta{animation:mdpYan 1s infinite}@keyframes mdpYan{50%{opacity:.25}}" +
      ".mdp-bilgi{font-size:15px;line-height:1.6;color:#3a3a3c;margin:4px 0 6px}.mdp-bilgi b{color:#1c1c1e}" +
      (S.cipKonum || "");
    var e = document.createElement("style"); e.textContent = css; document.head.appendChild(e);
  }

  var cip = null;
  function cipYap() {
    if (cip) return;
    cip = document.createElement("button");
    cip.type = "button"; cip.className = "mdp-cip";
    cip.innerHTML = '<span class="mdp-nokta"></span><span class="mdp-yazi">Depo</span>';
    cip.addEventListener("click", function () { if (!ls(L_JETON)) girisAc(); else bilgiAc(); });
    document.body.appendChild(cip);
  }
  function durumGoster(d, aciklama) {
    durum = d; durumYazi = aciklama || "";
    if (!cip) return;
    cip.className = "mdp-cip " + d;
    var bek = 0;
    try { if (D && ls(L_JETON)) bek = bekleyenler().length; } catch (e) {}
    var y = { bagli: "Depo bağlı", araniyor: "Depo aranıyor", cevrimdisi: "Depoya bağlanılamadı", giris: "Depoya giriş yap", kapali: "Depo kapalı" }[d] || "Depo";
    if (bek && d !== "giris") y += " · " + bek + " bekliyor";
    cip.querySelector(".mdp-yazi").textContent = y;
  }

  function perde(icerik) {
    var p = document.createElement("div");
    p.className = "mdp-perde";
    p.innerHTML = '<div class="mdp-kart">' + icerik + "</div>";
    document.body.appendChild(p);
    return p;
  }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  function tahminiAd() {
    var u = navigator.userAgent || "";
    if (/iPhone/.test(u)) return "iPhone";
    if (/iPad|Macintosh.*Mobile/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1)) return "iPad";
    if (/Android/.test(u)) return "Android telefon";
    if (/Windows/.test(u)) return "Dükkan bilgisayarı";
    return "Cihaz";
  }

  var girisPerdesi = null;
  function girisAc(not) {
    if (cip) cip.style.display = "";
    durumGoster("giris");
    if (girisPerdesi) return;
    girisPerdesi = perde(
      "<h2>Macar Depo</h2>" +
      "<p>" + esc(not || "Dükkandaki ortak depoya bağlanmak için bir kere giriş yapın. Bu cihaz sonra hatırlanır.") + "</p>" +
      '<label for="mdpAd">Bu cihazın adı</label><input id="mdpAd" autocomplete="off" maxlength="40" placeholder="ör. Ahmet\'in telefonu">' +
      '<label for="mdpSifre">Depo şifresi</label><input id="mdpSifre" type="password" autocomplete="current-password">' +
      '<div class="mdp-hata" id="mdpHata"></div>' +
      '<button class="mdp-btn" id="mdpGir">Giriş yap</button>' +
      '<button class="mdp-gec" id="mdpGec">Şimdilik depo olmadan kullan</button>'
    );
    var ad = girisPerdesi.querySelector("#mdpAd"), sf = girisPerdesi.querySelector("#mdpSifre"), btn = girisPerdesi.querySelector("#mdpGir"), h = girisPerdesi.querySelector("#mdpHata");
    ad.value = ls(L_AD) || tahminiAd();
    setTimeout(function () { sf.focus(); }, 60);
    function gir() {
      if (!sf.value) { h.textContent = "Şifreyi yazın."; sf.focus(); return; }
      btn.disabled = true; h.textContent = ""; btn.textContent = "Bağlanıyor...";
      girisYap(ad.value.trim() || tahminiAd(), sf.value).then(function () {
        girisPerdesi.remove(); girisPerdesi = null;
        baslat();
      }, function (e) {
        btn.disabled = false; btn.textContent = "Giriş yap";
        h.textContent = e && e.message ? e.message : "Bağlanılamadı.";
        sf.select();
      });
    }
    btn.addEventListener("click", gir);
    sf.addEventListener("keydown", function (e) { if (e.key === "Enter") gir(); });
    ad.addEventListener("keydown", function (e) { if (e.key === "Enter") sf.focus(); });
    girisPerdesi.querySelector("#mdpGec").addEventListener("click", function () {
      try { sessionStorage.setItem("macardepo_gec", "1"); } catch (e) {}
      girisPerdesi.remove(); girisPerdesi = null;
      durumGoster("giris");
    });
  }

  function ilkSecim(yerelSayi, depoSayi) {
    return new Promise(function (coz) {
      var p = perde(
        "<h2>Depoya ilk bağlantı</h2>" +
        "<p>Bu cihazda depoda olmayan <b>" + yerelSayi + "</b> kayıt var. Depoda <b>" + depoSayi + "</b> kayıt var. Ne yapılsın?</p>" +
        '<button class="mdp-btn" data-s="birlestir">İkisini birleştir</button>' +
        '<button class="mdp-btn ikinci" data-s="depodaki">Depodakini kullan, bu cihazdakini bırak</button>' +
        '<p style="margin:14px 0 0;font-size:12.5px">Birleştirince aynı kayıtlarda depodaki geçerli olur, yalnızca bu cihazda olanlar depoya eklenir. Bu cihazdakini bırakırsanız eski hali yine de yedek olarak saklanır.</p>'
      );
      p.addEventListener("click", function (e) {
        var b = e.target.closest("button[data-s]"); if (!b) return;
        p.remove(); coz(b.getAttribute("data-s"));
      });
    });
  }

  function bilgiAc() {
    var bek = D ? bekleyenler().length : 0;
    var url = ls(L_URL) || "-";
    var y = { bagli: "Bağlı, kayıtlar canlı eşitleniyor.", araniyor: "Depo aranıyor...", cevrimdisi: "Depoya şu an ulaşılamıyor. Program çalışmaya devam eder, değişiklikler bağlantı gelince gönderilir.", giris: "Giriş yapılmadı." }[durum] || "";
    var p = perde(
      "<h2>Macar Depo</h2>" +
      '<div class="mdp-bilgi">' + esc(y) + (durumYazi && durum === "cevrimdisi" ? '<br><span style="color:#8a8a8e;font-size:13px">' + esc(durumYazi) + "</span>" : "") + "</div>" +
      '<div class="mdp-bilgi">Cihaz: <b>' + esc(ls(L_AD) || "-") + "</b><br>Gönderilmeyi bekleyen: <b>" + bek + "</b></div>" +
      '<button class="mdp-btn" id="mdpSimdi">Şimdi eşitle</button>' +
      '<button class="mdp-btn ikinci" id="mdpKapat">Kapat</button>' +
      '<button class="mdp-gec" id="mdpCikis">Bu cihazın depo girişini kapat</button>'
    );
    p.addEventListener("click", function (e) { if (e.target === p) p.remove(); });
    p.querySelector("#mdpKapat").onclick = function () { p.remove(); };
    p.querySelector("#mdpSimdi").onclick = function () { p.remove(); ls(L_URL, null); baslat(); };
    p.querySelector("#mdpCikis").onclick = function () {
      if (!confirm("Bu cihazın depo girişi kapatılsın mı? Kayıtlar silinmez, tekrar bağlanmak için şifre gerekir.")) return;
      istek("/api/cikis", { method: "POST" }, 8000).catch(function () {});
      p.remove(); cikisYerel();
    };
  }

  /* ---------------- genel şema yardımcısı ----------------
     Programın verisini kayıt kayıt ayırır:
       diziler:  { musteriler: "id" }      -> d:musteriler:<id>
       haritalar:[ "fiyat" ]               -> h:fiyat:<anahtar>
       tekler:   [ "ayar" ]                -> t:ayar
       kumeler:  { gubreler: fn }          -> k:gubreler:<fn(öğe)>                */
  function sema(veriAl, tanim) {
    tanim = tanim || {};
    var diziler = tanim.diziler || {}, haritalar = tanim.haritalar || [], tekler = tanim.tekler || [], kumeler = tanim.kumeler || {};
    return {
      al: function () {
        var V = veriAl(), r = {};
        Object.keys(diziler).forEach(function (ad) {
          var alan = diziler[ad];
          (Array.isArray(V[ad]) ? V[ad] : []).forEach(function (x) { if (x && x[alan] != null && x[alan] !== "") r["d:" + ad + ":" + x[alan]] = x; });
        });
        haritalar.forEach(function (ad) {
          var o = V[ad]; if (!o || typeof o !== "object") return;
          Object.keys(o).forEach(function (k) { if (o[k] !== undefined) r["h:" + ad + ":" + k] = o[k]; });
        });
        tekler.forEach(function (ad) { if (V[ad] !== undefined && V[ad] !== null) r["t:" + ad] = V[ad]; });
        Object.keys(kumeler).forEach(function (ad) {
          var fn = kumeler[ad];
          (Array.isArray(V[ad]) ? V[ad] : []).forEach(function (x) { var a = fn(x); if (a) r["k:" + ad + ":" + a] = x; });
        });
        return r;
      },
      uygula: function (liste) {
        var V = veriAl();
        liste.forEach(function (x) {
          var p = x.k.split(":"), tip = p[0], ad = p[1], an = p.slice(2).join(":");
          var kopya = x.sil ? null : JSON.parse(JSON.stringify(x.v));
          if (tip === "d" && diziler[ad]) {
            var alan = diziler[ad];
            if (!Array.isArray(V[ad])) V[ad] = [];
            var i = -1; for (var n = 0; n < V[ad].length; n++) if (V[ad][n] && String(V[ad][n][alan]) === an) { i = n; break; }
            if (x.sil) { V[ad] = V[ad].filter(function (o) { return !o || String(o[alan]) !== an; }); }
            else if (i >= 0) V[ad][i] = kopya; else V[ad].push(kopya);
          } else if (tip === "h" && haritalar.indexOf(ad) >= 0) {
            if (!V[ad] || typeof V[ad] !== "object") V[ad] = {};
            if (x.sil) delete V[ad][an]; else V[ad][an] = kopya;
          } else if (tip === "t" && tekler.indexOf(ad) >= 0) {
            if (!x.sil) V[ad] = kopya;
          } else if (tip === "k" && kumeler[ad]) {
            var fn = kumeler[ad];
            if (!Array.isArray(V[ad])) V[ad] = [];
            var j = -1; for (var m = 0; m < V[ad].length; m++) if (fn(V[ad][m]) === an) { j = m; break; }
            if (x.sil) V[ad] = V[ad].filter(function (o) { return fn(o) !== an; });
            else if (j >= 0) V[ad][j] = kopya; else V[ad].push(kopya);
          }
        });
      }
    };
  }

  /* ---------------- dışa açılan ---------------- */
  window.MacarDepo = {
    sema: sema,
    // ayar: { uyg, renk, al, uygula, kaydet, tazele, cipKonum }
    kur: function (ayar) {
      S = ayar;
      D = dOku();
      if (D && !D.taban) D = null;
      function hazir() {
        stil(); cipYap();
        if (ls(L_JETON)) { baslat(); return; }
        // Hiç giriş yapılmamış: depo gerçekten varsa giriş iste, yoksa hiçbir şey gösterme.
        cip.style.display = "none";
        adresBul().then(function () {
          cip.style.display = "";
          var gecildi = false; try { gecildi = sessionStorage.getItem("macardepo_gec") === "1"; } catch (e) {}
          if (gecildi) durumGoster("giris"); else girisAc();
        }, function () { /* depo kurulmamış ya da kapalı: program eskisi gibi çalışır */ });
      }
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hazir); else hazir();
      // Program bir şey kaydettiğinde depoya gönder
      window.addEventListener("online", function () { if (durum !== "bagli") baslat(); });
      document.addEventListener("visibilitychange", function () { if (!document.hidden && durum !== "bagli" && ls(L_JETON)) baslat(); });
    },
    // Programın kaydet() fonksiyonundan sonra çağrılır
    degisti: function () {
      if (!S || kendiKaydim || ilkEsitleme) return;
      if (!D) return;
      itZamanla();
    },
    durum: function () { return { durum: durum, bekleyen: D && S ? bekleyenler().length : 0, son: D && D.son, cihaz: ls(L_AD), adres: ls(L_URL) }; },
    girisAc: function () { girisAc(); },
    _yenidenBaslat: baslat
  };
})();
