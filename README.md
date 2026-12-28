# Discord Deck

Telefonu Discord üçün Stream Deck tipli uzaqdan idarə panelinə çevirən layihə. Paketə Android APK mənbə kodu, offline WebView/PWA interfeysi, Windows alıcı serveri və GitHub Actions build workflow-u daxildir.

## Layihə strukturu

```text
DiscordDeck/
├── windows_receiver/       # Python 3 Windows HTTP + opsional Bluetooth COM alıcısı
├── web/                    # PWA / brauzer interfeysi
├── android/                # Kotlin Android WebView tətbiqi
├── .github/workflows/      # Buludda APK build
└── docs/                   # Quraşdırma və protokol qeydləri
```

## 1. Windows alıcısını başlatmaq

1. Windows PC-də Python 3.10+ quraşdırın və layihənin `windows_receiver` qovluğunu açın.
2. `baslat_wifi.bat` faylını iki dəfə klikləyin.
3. Windows Firewall soruşarsa, Python üçün Private networks girişinə icazə verin.
4. Konsolda göstərilən `APP TOKEN` dəyərini telefondakı Discord Deck → Ayarlar → Bağlantı → **PC alıcı tokeni** sahəsinə daxil edin.
5. Wi-Fi rejimində PC-nin lokal IPv4 ünvanını daxil edin (məsələn, `192.168.1.25`), port `8765` qalsın.
6. **Bağlantını test et** düyməsinə basın.

PC və telefon eyni Wi-Fi/LAN şəbəkəsində olmalıdır. Windows-da IP-ni görmək üçün `ipconfig` əmrindən istifadə edin.

Server yalnız Python standart kitabxanasından istifadə edir. Wi-Fi və USB HTTP rejimləri üçün pip paketi tələb olunmur.

### Təhlükəsizlik

Alıcı klaviatura əmrlərini icra etdiyi üçün HTTP `POST /trigger` sorğusu token tələb edir. Token hər başladılışda təsadüfi yaradılır və Windows konsolunda göstərilir. Onu yalnız öz telefonunuzda saxlayın və etibarsız şəxslərlə paylaşmayın. Serveri ictimai internetə port-forward etməyin; yalnız etibarlı lokal şəbəkədə işlədin.

## 2. USB bağlantısı

**ADB Reverse** üsulu:

1. Android telefonda Developer options və USB debugging aktiv edin.
2. Telefona USB kabeli ilə PC-yə qoşulun və telefonda debugging icazəsini təsdiqləyin.
3. Android Platform Tools (ADB) quraşdırılmış olmalıdır.
4. `baslat_usb_adb.bat` faylını başladın. Skript bu əmri icra etməyə çalışır:

```bat
adb reverse tcp:8765 tcp:8765
```

5. Tətbiqdə Bağlantı modu `USB` seçin və **USB üçün 127.0.0.1 doldur** düyməsinə basın. Port `8765` və PC tokeni saxlanmalıdır.

Alternativ olaraq USB Tethering aktiv edib telefon və PC arasında routable IP bağlantısından istifadə edə bilərsiniz. Bu halda PC-nin tethering interfeysinin IP ünvanını daxil edin.

## 3. Android APK

Tətbiq `com.discorddeck.app` paket adından, `minSdk 24`, `targetSdk 34` və Kotlin-dən istifadə edir. Android Studio məcburi deyil: GitHub Actions APK yarada bilər.

1. Bu layihəni GitHub repository-yə push edin.
2. GitHub-da **Actions → Build Discord Deck APK → Run workflow** seçin. `android/**` faylları dəyişəndə workflow avtomatik də işə düşür.
3. Build tamamlandıqdan sonra `discord-deck-debug-apk` artifact-ını endirin.
4. APK faylını telefona köçürüb quraşdırın. Android-in tələb etdiyi halda həmin mənbə üçün APK quraşdırma icazəsi verin.

Nəticə faylının yolu: `android/app/build/outputs/apk/debug/app-debug.apk`.

## 4. Bluetooth Classic SPP

1. Windows PC-ni Android telefonla Bluetooth ayarlarından pair edin.
2. Windows-da Bluetooth Advanced/COM Ports bölməsindən **Incoming** virtual COM port yaradın və port adını qeyd edin (məsələn, `COM6`).
3. Bluetooth SPP dinləyicisi üçün opsional pyserial quraşdırın:

```bat
py -3 -m pip install pyserial
```

4. `baslat_bluetooth.bat` faylını başladın və incoming COM portunu daxil edin. Server COM portunu `9600` baud ilə açacaq.
5. Android tətbiqində Ayarlar → Bluetooth → Cütləşdirilmiş cihazları yenilə → PC-ni seç → Bağlan.

Tətbiq əvvəl standart SPP UUID `00001101-0000-1000-8000-00805F9B34FB` ilə qoşulmağa çalışır, sonra RFCOMM kanal 4 fallback-ını yoxlayır. Bəzi cihazlarda Windows Bluetooth sürücüsü və pairing konfiqurasiyasına görə SPP bağlantısı işləməyə bilər.

Wi-Fi/USB serveri sıfır-asılılıqlıdır; `pyserial` yalnız Bluetooth COM dinləyicisi üçün opsionaldır.

## 5. Web Bluetooth (BLE)

PWA interfeysində Web Bluetooth client mövcuddur. O, aşağıdakı GATT service/characteristic UUID-lərini axtarır:

- Service: `e1040001-7b2a-4c4e-9a73-31deadc0de01`
- Write characteristic: `e1040002-7b2a-4c4e-9a73-31deadc0de01`

BLE client Chrome/Edge kimi Web Bluetooth dəstəkləyən brauzerdə HTTPS secure context tələb edir. Android WebView daxilində Web Bluetooth API ümumiyyətlə dəstəklənmədiyi üçün native APK-da Bluetooth Classic SPP istifadə olunur. **Bu repodakı Windows Python server hazırda BLE GATT peripheral yaratmır**; BLE rejimi UUID-ləri yuxarıdakı kimi təqdim edən ayrıca uyğun GATT qəbuledicisi/bridge olduqda işləyir. Standart Windows PC receiver üçün Wi-Fi, USB və Bluetooth SPP istifadə edin.

## 6. Discord qısayolları

Paneldəki qısayollar ilkin olaraq belə qurulub:

| Əməliyyat | İlkin qısayol |
|---|---|
| Mikrofon aç/bağla | `Ctrl+Shift+M` |
| Deafen | `Ctrl+Shift+D` |
| Kamera | `Ctrl+Shift+C` |
| Ekran yayını | `Ctrl+Shift+S` |
| Soundboard | `Ctrl+Shift+B` |
| Kanaldan çıx | `Ctrl+Shift+K` |
| Push-to-Talk | `V` |

Discord-un **User Settings → Keybinds** bölməsində eyni kombinasiyaları təyin edin. Əgər Discord-da başqa qısayol seçilibsə, tətbiqin Ayarlar → Kısayollar bölməsində də eyni dəyəri yazın.

Windows serveri `SendInput` və `MapVirtualKeyW` ilə scan-code əsaslı klaviatura hadisələri göndərir. PTT `pointerdown → down`, `pointerup/pointercancel → up` məntiqi ilə işləyir; pəncərə fokusunu itirdikdə də buraxma əmri göndərilir. Kilidləmə seçimi PTT-ni toggle rejiminə keçirir.

## 7. Məhdudiyyətlər və qeydlər

- Discord-un real mute/deafen/camera/stream vəziyyəti oxunmur. Panel yalnız qısayol əmri göndərir və uğurlu göndərişdən sonra öz lokal indikatorunu dəyişir.
- Bu, Discord-un rəsmi API inteqrasiyası deyil; Discord tətbiqi açıq olmalı və təyin edilmiş keybind-lər işləməlidir.
- Bəzi oyunlar `SendInput` klaviatura hadisələrini administrator səviyyəsində və ya anti-cheat məhdudiyyətləri altında qəbul etməyə bilər. Serveri lazım olduqda eyni və ya uyğun icazə səviyyəsində başladın. Anti-cheat sistemlərini keçmək üçün nəzərdə tutulmayıb.
- `GET /ping` status üçündür və token tələb etmir; əmrlər göndərən `POST /trigger` tokenlə qorunur.
- Demo rejimi PC olmadan interfeys və PTT davranışını sınaqdan keçirir; Discord-a əmr göndərmir.

## 8. Brauzerdə/PWA kimi istifadə

Windows receiver işlədikdə telefonun Chrome brauzerində `http://PC_IP:8765/` ünvanını açmaq olar. Eyni lokal şəbəkə tələbi qüvvədədir. Brauzerdə quraşdırma (Add to Home screen) üçün HTTPS və uyğun host tövsiyə olunur; HTTP lokal PWA imkanları brauzerə görə məhdud ola bilər. Android APK isə interfeysi lokal asset-lərdən offline açır.
