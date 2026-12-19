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

- Yayın her `git push` sonrası otomatik yenilenir.
- E-posta gönderimi için Render panelinde servis → **Environment** bölümüne ekleyin:
  - `RESEND_API_KEY` = https://resend.com adresinden alınan anahtar
  - `MAIL_FROM` = `Muhabbet <onboarding@resend.dev>` (test için) veya doğrulanmış alan adınızdan bir adres
- Ücretsiz Render planında dosya sistemi kalıcı değildir; yeniden başlatmada hesaplar ve mesajlar silinir. Kalıcı veri için ücretli disk veya harici veritabanı gerekir.
- Render'da servis 15 dakika hareketsizlikten sonra uyur; ilk açılış 30-50 saniye sürebilir.
