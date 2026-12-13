# CloudGST 6.4.3 · Registration Basket

### पहली बार सेटअप

1. अपनी मौजूदा Google Sheet → **Extensions → Apps Script** खोलें। पहले कोड का बैकअप रखें। उसी प्रोजेक्ट का AppSync कोड [APPS_SCRIPT_AppSync.gs](../APPS_SCRIPT_AppSync.gs) से अपडेट करें। नया प्रोजेक्ट न बनाएँ।
2. **Project Settings → Script Properties** में `SYNC_SECRET` पहले से है तो वही रखें। नहीं है तो एक लंबा, अलग, रैंडम secret बनाएँ। इसे चैट में न भेजें। यह सेट करने पर मौजूदा Sheet Sync के लिए भी हर डिवाइस पर secret ज़रूरी होगा।
3. **Deploy → Manage deployments → Edit → New version → Deploy** करें। मौजूदा `/exec` URL बनाए रखें। उसी Drive मालिक के रूप में चलाएँ और ज़रूरत पर Drive access authorize करें।
4. हर अधिकृत Android, iPhone/iPad और Windows ऐप की Sync settings में वही Web App URL और `SYNC_SECRET` डालें। **New GST Registration → Save As** पर पहली बार अलग Basket Password (कम से कम 12 अक्षर, बेहतर है लंबा रैंडम पासफ़्रेज़) बनाकर सुरक्षित password manager में रखें। दूसरे डिवाइस पर यही पासवर्ड डालना है। इस पासवर्ड को रीसेट कर पुरानी फ़ाइलें नहीं खोली जा सकतीं।

### रोज़ का काम

- दूसरे क्लाइंट की फ़ाइलें जोड़ने से **पहले New** दबाएँ। WhatsApp से आने वाली फाइलें Document Basket में जोड़ें। यह स्थानीय कॉपी है, अपने आप Drive पर नहीं जाती।
- स्कैन और क्रॉप के बाद **Basket में रखें** दबाएँ। ऐप में वापस आकर Scanner की गिनती और क्लाइंट जाँचें। फिर **Save** दबाकर सफलता का संदेश आने दें। पहली बार नाम दें; बाद में Save उसी फ़ाइल को अपडेट करेगा। **Save As** अलग ID वाली कॉपी बनाता है।
- दूसरे डिवाइस पर **Open** दबाएँ, नाम, फर्म या मोबाइल खोजें और नाम पर टैप करें। पुष्टि करने पर स्थानीय कॉपी बदलती है। दस्तावेज़ Basket में और Scanner के बदलाव **GST Portal खोलें** पर मिलेंगे। पहले से भरा हुआ पोर्टल पेज, लॉगिन, OTP, CAPTCHA और दूसरे स्थानीय Saved Records इसमें शामिल नहीं हैं।
- **Sync** केवल सूची रीफ़्रेश करता है। दूसरे डिवाइस पर अपडेट हुआ तो पुराने बदलाव Save As से अलग रखें या नई कॉपी Open करें। स्थानीय Clear से Cloud कॉपी नहीं हटती; **Open → हटाएँ** अलग कार्रवाई है।

### Storage और सुरक्षा

Drive में `CloudGST Registration - Encrypted Baskets` के अंदर AES-GCM encrypted हिस्से रहते हैं। Apps Script properties में encrypted index, random salt, revision pointers और folder ID हैं। फ़ोल्डर या properties को न हटाएँ। केवल एक का बैकअप काफ़ी नहीं है। पुराने संस्करण और हटाई हुई कॉपियाँ Drive Trash में जा सकती हैं। `SYNC_SECRET` रखने वाला व्यक्ति डेटा हटा सकता है; इसे सिर्फ़ भरोसेमंद डिवाइस पर रखें। स्थानीय कॉपियाँ Basket Password से सुरक्षित नहीं हैं; डिवाइस लॉक रखें।

प्रति मूल फ़ाइल 20 MB तक। पूरे पैकेज की सीमा 192 MiB है, जिसमें Base64, मूल फ़ाइलें और संपादित कॉपियाँ शामिल हैं। डिवाइस की मेमोरी, Drive और Apps Script quotas भी लागू हैं। पहले किसी गैर-संवेदनशील नमूने के साथ दो डिवाइस पर Save/Open जाँचें।
