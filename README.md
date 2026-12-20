# Muhabbet — Gerçek Zamanlı Sohbet

Node.js, Express ve Socket.IO ile yazılmış gerçek zamanlı sohbet sitesi. Kayıt gerekmez: bir takma ad seçip odalara katılırsın.

## Özellikler

- Kişisel sohbetlerde sesli ve görüntülü arama (WebRTC); uygulama kapalıyken gelen aramalar için push bildirimi
- Uygulama açılınca bildirim izni istenir; mesaj ve arama bildirimleri uygulama kapalıyken de gelir
- Telefon, tablet ve masaüstü için uyumlu arayüz (kayıt formu dahil)
- Tüm veriler JSON dosyalarında saklanır, silinen mesajlar/gruplar arşive alınır (hiçbir şey silinmez)
- UptimeRobot için girişsiz uyandırma adresi: `/wake`

- Anlık mesajlaşma (Socket.IO, WebSocket)
- 4 sohbet odası: `#genel`, `#teknoloji`, `#oyun`, `#müzik`
- Çevrimiçi kullanıcı listesi ve bulundukları oda
- "Yazıyor…" göstergesi
- Okunmamış mesaj sayacı (diğer odalarda)
- Emoji seçici, Enter ile gönder, Shift+Enter ile yeni satır
- Gün ayırıcıları, gruplanmış mesajlar, sistem bildirimleri
- Mobil uyumlu tasarım (açılır kenar çubuğu)
- Bağlantı koptuğunda otomatik yeniden bağlanma
- Mesaj geçmişi `data/messages.json` dosyasında tutulur (ilk açılışta örnek mesajlar eklenir)

## Yerelde çalıştırma

```bash
npm install
npm start
```

Tarayıcıda `http://localhost:3001` adresini aç.

## Render ile yayına alma

Depoda `render.yaml` dosyası var. Render'da:

1. [Render paneline](https://dashboard.render.com) gir ve GitHub hesabınla giriş yap.
2. **New +** → **Blueprint** seç.
3. `muhabbet-chat` deposunu bağla. Render ayarları `render.yaml` dosyasından okur.
4. **Apply** düğmesine bas. Yayın birkaç dakika içinde hazır olur.

Alternatif olarak **New +** → **Web Service** seç:

- Build Command: `npm install`
- Start Command: `npm start`
- Health Check Path: `/health`
- Instance Type: Free

> Not: Render'ın ücretsiz planında dosya sistemi kalıcı değildir. Servis yeniden başladığında mesaj geçmişi sıfırlanır; canlı sohbet çalışmaya devam eder. Kalıcı geçmiş için kalıcı disk veya harici bir veritabanı gerekir.

## Ortam değişkenleri

| Değişken | Varsayılan | Açıklama |
| --- | --- | --- |
| `PORT` | `3001` | Sunucu portu (Render otomatik verir) |
| `GITHUB_BACKUP_TOKEN` | — | İsteğe bağlı: GitHub JSON yedeği için yazma yetkili anahtar |
| `GITHUB_BACKUP_REPO` | — | İsteğe bağlı: yedek deposu (`kullanici/depo`) |
| `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` | — | İsteğe bağlı: arama için TURN sunucusu |

## Uyandırma ve veri

- UptimeRobot adresi: `https://muhabbet-chat.onrender.com/wake` (giriş gerektirmez, hızlı yanıt verir).
- Veri dosyaları: `data/db.json`, `data/archive.json`, `data/backups/`. Render'da kalıcılık için BUILD.md → "Sunucu tarafı" bölümüne bakın.
