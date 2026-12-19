# Muhabbet — Gerçek Zamanlı Sohbet

Node.js, Express ve Socket.IO ile yazılmış gerçek zamanlı sohbet sitesi. Kayıt gerekmez: bir takma ad seçip odalara katılırsın.

## Özellikler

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

1. Render paneline gir ve GitHub hesabınla giriş yap.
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
