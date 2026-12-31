# PartyTube TV (Android TV App)

แอป Android TV ขนาดเบา (WebView Wrapper) สำหรับกล่อง Android TV, Google TV และกล่อง AOSP TV Box โดยเฉพาะ

## ฟีเจอร์หลัก
- **ไอคอนบนหน้าแรก Android TV Launcher** (`LEANBACK_LAUNCHER` + `LAUNCHER`)
- **ปลดล็อก YouTube Autoplay พร้อมเสียงอัตโนมัติ** (`mediaPlaybackRequiresUserGesture = false`)
- **กันจอดับระดับ OS** (`FLAG_KEEP_SCREEN_ON`) ใช้งานได้ทั้ง HTTPS และ HTTP ในวง LAN
- **เต็มจอ 100%** ไม่มีแถบ URL ของเบราว์เซอร์
- **จับคู่ทีวีด้วยรหัส 6 ตัวหรือสแกน QR** ผ่านหน้า `/tv` ไม่ต้องพิมพ์ลิงก์ยาวๆ ด้วยรีโมต
- **รองรับรีโมตทีวี**:
  - `Play / Pause` บนรีโมตควบคุมการเล่นเพลงได้ทันที
  - `Back` หรือ `Menu` เปิดเมนูสลับห้อง / โหลดใหม่ / เปลี่ยน Server URL / ออกจากแอป

---

## วิธี Build ไฟล์ `.apk`

### วิธีที่ 1: Build บน GitHub Actions (ไม่ต้องลง Android Studio)
1. Push โค้ดขึ้น GitHub
2. ไปที่แท็บ **Actions** → เลือก workflow **Build Android TV APK** → กด **Run workflow**
3. (ไม่บังคับ) กรอก `partytube_url` เป็น URL หน้าเว็บ PartyTube ของคุณ (เช่น `https://partytube.vercel.app`) เพื่อฝังค่าเริ่มต้นไว้ในแอป (หรือตั้งเป็น Repository Variable ชื่อ `PARTYTUBE_TV_URL`)
   - *หากไม่กรอก แอปจะขึ้นหน้าให้พิมพ์ URL ครั้งแรกตอนเปิดบนทีวีแล้วจำค่าไว้ให้อัตโนมัติ*
4. เมื่อรันเสร็จ ดาวน์โหลดไฟล์ `PartyTube-TV.apk` จากส่วน **Artifacts**

### วิธีที่ 2: Build บนเครื่องตัวเอง (ต้องมี Android SDK + JDK 17+)
```bash
cd apps/android-tv

# Build โดยระบุ URL หน้าเว็บเริ่มต้น
gradle assembleDebug -PPARTYTUBE_TV_URL=https://your-partytube-domain.vercel.app

# หรือ Build แบบให้ไปกรอก URL ตอนเปิดแอปครั้งแรกบนทีวี
gradle assembleDebug
```
ไฟล์ APK จะอยู่ที่ `apps/android-tv/app/build/outputs/apk/debug/app-debug.apk`

---

## วิธีติดตั้งลงกล่อง Android TV
เลือกวิธีที่สะดวก:
1. **ผ่าน USB Flash Drive**: ก๊อปปี้ไฟล์ `PartyTube-TV.apk` ใส่แฟลชไดรฟ์ → เสียบกล่อง → เปิดผ่าน File Manager แล้วกดติดตั้ง (อนุญาต *Install unknown apps*)
2. **ผ่านแอป Downloader by AFTVnews** (โหลดจาก Play Store บนทีวี): ใส่ลิงก์ดาวน์โหลดไฟล์ APK แล้วติดตั้งได้เลย
3. **ผ่าน ADB (จากคอมพิวเตอร์ใน Wi-Fi เดียวกัน)**:
   ```bash
   adb connect <TV_IP>:5555
   adb install -r PartyTube-TV.apk
   ```

---

## วิธีใช้งานบนทีวี
1. เปิดแอป **PartyTube TV** บนกล่อง Android TV (ครั้งแรกใส่ URL หน้าเว็บ PartyTube ถ้ายังไม่ได้ฝังตอน build)
2. หน้าจอทีวีจะแสดง **QR Code** และ **รหัสเชื่อมต่อ 6 ตัว**
3. **เชื่อมต่อจากมือถือ Host** ได้ 2 แบบ:
   - **สแกน QR บนทีวี** → มือถือจะเปิดหน้าสร้างห้องใหม่ (หรือเลือกห้องโฮสต์เดิม) แล้วเชื่อมทีวีให้อัตโนมัติทันที
   - หรือในหน้า Host ที่เปิดอยู่แล้ว กดปุ่ม **แยกจอทีวี (Set up TV display)** → กรอกรหัส 6 ตัวจากหน้าจอทีวี → กด **เชื่อมต่อทีวี**
4. ทีวีจะตัดเข้าห้องปาร์ตี้แบบเต็มจอและเริ่มเล่นเพลง YouTube พร้อมเนื้อเพลงคาราโอเกะอัตโนมัติ

> **หมายเหตุ:** แนะนำให้อัปเดตแอป **Android System WebView** บนกล่อง Android TV จาก Play Store ให้เป็นเวอร์ชันล่าสุด เพื่อให้ YouTube IFrame เล่นได้ลื่นที่สุด
