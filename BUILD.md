# Muhabbet — Uygulama Derleme Rehberi (APK ve EXE)

Site: https://muhabbet-chat.onrender.com

Bu klasördeki `desktop/` kısmı Windows için hazır bir Electron kabuğudur. Android APK için ise sunucuda derleme gerekmez; Microsoft'un PWABuilder aracı canlı siteyi kullanır.

## 1) Android APK (PWABuilder — en kolay yol)

PWABuilder, canlı PWA sitesinden imzalı APK üretir. Android Studio veya Java kurmanız gerekmez.

1. Tarayıcıda https://www.pwabuilder.com adresini açın.
2. Site adresi kutusuna `https://muhabbet-chat.onrender.com` yazıp **Start** düğmesine basın.
3. Rapor açılınca **Package for stores** → **Android** seçeneğine girin.
4. **Package ID** olarak `app.muhabbet.chat` yazın. Uygulama adı `Muhabbet` kalsın.
5. **Signing key** bölümünde PWABuilder'ın otomatik anahtar üretmesini seçin. Bu anahtarı ve şifresini kaydedin; ileride güncelleme yüklemek için gerekir.
6. **Download Package** düğmesine basın. İnen zip içindeki `.apk` dosyası telefonunuza kurulabilir.
   - APK'nın içindeki site canlı adresi yükler; sitede yaptığımız her güncelleme uygulamaya da yansır.
   - Bildirimler Android'de uygulama kurulunca izin istendiğinde çalışır.
7. Telefonda kurmak için: dosyayı telefona atın, **Bilinmeyen kaynaklardan yükle** iznini verin ve APK'ya dokunun.

Not: Play Store'a yüklemek isterseniz PWABuilder aynı ekranda `.aab` dosyası da üretir.

## 2) Windows EXE (Electron — bu depoda hazır)

`desktop/` klasörü uygulamayı kendi penceresinde açar. Derleme için Windows 10/11 ve Node.js gerekir.

1. Bilgisayara Node.js kurun: https://nodejs.org (LTS sürümü yeterli).
2. Bu depoyu indirin (Code → Download ZIP) ve klasöre çıkarın.
3. Komut istemini (cmd) açın ve şu komutları sırayla çalıştırın:

```
cd muhabbet-chat-main\desktop
npm install
npm start
```

`npm start` uygulamayı pencerede açar; denemek için bunu kullanın.

4. Kurulum dosyasını üretmek için:

```
npm run dist
```

Bu komut `desktop\dist` klasörüne iki dosya koyar:
- `Muhabbet Setup 2.0.0.exe` — kurulum dosyası (masaüstü kısayolu oluşturur).
- `Muhabbet 2.0.0.exe` — kurulum gerektirmeyen taşınabilir sürüm.

İlk derlemede Electron ve derleyici indirilir (yaklaşık 250 MB); internet gerekir.

Not: Uygulama ikonu için `desktop/` klasörüne 256x256 bir `icon.ico` koyup `desktop/package.json` içindeki `build.win` alanına `"icon": "icon.ico"` ekleyebilirsiniz.

## 3) Sunucu tarafı (Render)

- **UptimeRobot uyandırma adresi:** `https://muhabbet-chat.onrender.com/wake` (kısayollar: `/ping`, `/uptimerobot`). Bu adres giriş ekranını aşar, giriş gerektirmez ve hemen `ok` yanıtı verir. UptimeRobot'ta HTTP(s) izleyicisi olarak bu adresi ekleyin (5 dakikada bir). Uygulamanın kendisi `/` adresindedir.
- **Sesli/görüntülü arama:** Arama sinyalleri Socket.IO üzerinden gider, ses/görüntü tarayıcılar arasında doğrudan (WebRTC) akar. Sıkı güvenlik duvarı arkasındaki ağlar için isteğe bağlı ortam değişkenleri: `TURN_URL` (virgülle birden fazla), `TURN_USERNAME`, `TURN_CREDENTIAL`.
- **Bildirimler:** Kullanıcı uygulamayı açınca bildirim izni istenir. İzin verilince cihaz abone edilir; mesaj ve arama bildirimleri uygulama kapalıyken de gelir. VAPID anahtarları veri dosyasına kaydedilir, sunucu yeniden başlasa da abonelikler bozulmaz. İsterseniz Render panelinde `VAPID_PUBLIC_KEY` ve `VAPID_PRIVATE_KEY` de tanımlayabilirsiniz.
- **JSON veri ve silinmeme:** Tüm veriler `data/db.json` (hesaplar, oturumlar, sohbetler, mesajlar, bildirim abonelikleri, VAPID), `data/archive.json` (silinen mesajlar, düzenleme geçmişi, silinen gruplar) ve `data/backups/db-YYYY-AA-GG.json` (günlük tam kopya, son 60 gün) dosyalarında tutulur. Mesajlar artık 500 ile sınırlanmaz, silinen hiçbir mesaj/grup yok edilmez; arşive alınır.
- **Render yeniden başlatmalarında kalıcılık:** Render'ın ücretsiz planında disk kalıcı değildir. İki seçenek vardır:
  1. **Render Disk (önerilen, ücretli plan):** Servise bir disk ekleyin ve bağlama noktasını (mount path) `/opt/render/project/src/data` yapın.
  2. **GitHub JSON yedeği (ücretsiz):** GitHub'da boş bir özel depo açın (örn. `kullanici/muhabbet-veri`) ve ilk dosyayı oluşturmak için depoya bir `README.md` ekleyin. Render panelinde servis → **Environment** bölümüne ekleyin:
     - `GITHUB_BACKUP_TOKEN` = depoya yazma yetkili GitHub anahtarı (fine-grained token, Contents: Read and write)
     - `GITHUB_BACKUP_REPO` = `kullanici/muhabbet-veri`
     - İsteğe bağlı: `GITHUB_BACKUP_BRANCH`, `GITHUB_BACKUP_PATH` (varsayılan `muhabbet-data`)
     Sunucu veriyi bu depoya JSON olarak yazar; sunucu boş bir diske başlarsa veriyi otomatik olarak depodan geri yükler. Sırları sohbete veya dosyaya yazmayın.


- Yayın her `git push` sonrası otomatik yenilenir.
- E-posta gönderimi için Render panelinde servis → **Environment** bölümüne ekleyin:
  - `RESEND_API_KEY` = https://resend.com adresinden alınan anahtar
  - `MAIL_FROM` = `Muhabbet <onboarding@resend.dev>` (test için) veya doğrulanmış alan adınızdan bir adres
- Ücretsiz Render planında dosya sistemi kalıcı değildir; yukarıdaki iki seçenekten biri (Render Disk veya GitHub JSON yedeği) kurulmazsa yeniden başlatmada veriler sıfırlanır.
- Render'da servis 15 dakika hareketsizlikten sonra uyur; ilk açılış 30-50 saniye sürebilir.
