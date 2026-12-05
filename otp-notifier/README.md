# GST OTP Notifier (Android APK)

Ek lightweight standalone Android app jo tumhare Gmail par aane wale **GST EVC OTP** (`GST REG-01`, `GSTR-1`, `GSTR-3B`, Email Validation OTP, etc.) ko **1–3 second** mein read karke heads-up notification dikhata hai — **1-tap `Copy` button** aur optional **Auto-Copy** ke saath.

---

## Step 1: GitHub Actions se APK Kaise Banayein (2–3 Minute)

1. GitHub par ek naya **Private** repository banao (e.g., `gst-otp-notifier`).
2. Is ZIP ko unzip karke saari files (`.github/workflows/build-apk.yml` samet) us repo ke root mein upload/push kar do.
3. GitHub repo ke **Actions** tab mein jao — **Build GST OTP Notifier APK** workflow automatic chal jayega.
4. 2–3 minute mein green tick aate hi workflow run kholo aur niche **Artifacts** section se **`GST-OTP-Notifier-v1.0-APK`** download karke phone mein install kar lo.

---

## Step 2: Google Account se 16-Digit App Password Kaise Banayein

1. Google Account kholo: `myaccount.google.com/security`
2. **2-Step Verification** ON karo (agar pehle se ON nahi hai).
3. Search bar mein **"App passwords"** search karo (ya open karo `myaccount.google.com/apppasswords`).
4. App name daalo: `GST OTP Notifier` -> **Create** par click karo.
5. Jo 16-letter password mile (e.g., `abcd efgh ijkl mnop`), use copy karke app mein daal do (spaces automatic hat jayenge).

---

## Step 3: Phone Setup (100% Instant Alerts ke liye)

1. App open karke **Gmail ID** aur **16-digit App Password** daalo, aur **Save & Start Monitoring** dabao.
2. **Allow Unrestricted Background** button par tap karke Battery Optimization off kar do taaki Android background service ko band na kare.
3. Upar **Test** button dabakar check kar lo ki heads-up notification aur **`Copy`** button sahi kaam kar raha hai.
