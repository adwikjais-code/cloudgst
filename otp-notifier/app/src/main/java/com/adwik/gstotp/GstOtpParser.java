package com.adwik.gstotp;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class GstOtpParser {

    public static final class ParsedOtp {
        public final String otp;
        public final String clientName;
        public final String formRef;

        public ParsedOtp(String otp, String clientName, String formRef) {
            this.otp = otp;
            this.clientName = clientName;
            this.formRef = formRef;
        }
    }

    // 1. Exact GST EVC pattern: "Your One Time Password (OTP) for Electronic Verification of the Form is F94EDF."
    private static final Pattern P_EVC_EXACT = Pattern.compile(
            "Electronic\\s+Verification.{0,60}?Form\\s+is\\s*[:\\-]?\\s*([A-Za-z0-9]{6})\\b",
            Pattern.CASE_INSENSITIVE | Pattern.DOTALL
    );

    // 2. General GST OTP pattern across newlines: "One Time Password (OTP) ... is 123456 / F94EDF"
    private static final Pattern P_OTP_GENERAL = Pattern.compile(
            "(?:One\\s+Time\\s+Password\\s*(?:\\(OTP\\))?|EVC\\s*OTP|Email\\s*OTP|Verification\\s*Code|\\bOTP\\b).{0,120}?\\bis\\s*[:\\-]?\\s*([A-Za-z0-9]{6})\\b",
            Pattern.CASE_INSENSITIVE | Pattern.DOTALL
    );

    // 3. Direct OTP: XXXXXX or OTP - XXXXXX fallback
    private static final Pattern P_OTP_COLON = Pattern.compile(
            "(?:\\bOTP\\b|Verification\\s*Code|One\\s+Time\\s+Password(?:\\s*\\(OTP\\))?)\\s*[:\\-]\\s*([A-Za-z0-9]{6})\\b",
            Pattern.CASE_INSENSITIVE | Pattern.DOTALL
    );

    // 4. Reverse order: "123456 is your One Time Password / OTP"
    private static final Pattern P_OTP_REVERSE = Pattern.compile(
            "\\b([A-Za-z0-9]{6})\\s+is\\s+(?:your|the)\\s+(?:One\\s+Time\\s+Password|OTP|EVC)",
            Pattern.CASE_INSENSITIVE | Pattern.DOTALL
    );

    // Client name after "Dear Sir/Madam," on next line
    private static final Pattern P_CLIENT_NEXT_LINE = Pattern.compile(
            "Dear\\s+Sir/Madam\\s*,?\\s*[\\r\\n]+\\s*([^\\r\\n,]{2,60})",
            Pattern.CASE_INSENSITIVE
    );

    // Client name on same line: "Dear ASHIQUE ALI,"
    private static final Pattern P_CLIENT_SAME_LINE = Pattern.compile(
            "Dear\\s+(?!Sir/Madam|Applicant|Taxpayer|User)([^\\r\\n,]{2,60})",
            Pattern.CASE_INSENSITIVE
    );

    // Form code extraction (e.g., GST REG-01, GSTR-1, GSTR-3B, GST RFD-01, DRC-03, CMP-08)
    private static final Pattern P_FORM_CODE = Pattern.compile(
            "\\b((?:GST\\s+)?(?:REG|RFD|DRC|CMP|ITC|PMT|TRAN|PCT|ADT|APL|ASMT|SPL)-\\d+[A-Z]?|GSTR-\\d+[A-Z]?)\\b",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern P_REFERENCE_LINE = Pattern.compile(
            "in\\s+reference\\s+to\\s+(?:the\\s+)?([^.\\r\\n]{4,70})",
            Pattern.CASE_INSENSITIVE
    );

    private static final Set<String> COMMON_6CHAR_WORDS = new HashSet<>(Arrays.asList(
            "PLEASE", "REGARD", "SYSTEM", "NUMBER", "PORTAL", "VALIDA", "VERIFY", "ONLINE",
            "HEREBY", "ISSUED", "RETURN", "FILING", "ACCESS", "SUBMIT", "ACTIVE", "STATUS",
            "FACADE", "DECADE", "DEFACE", "EFFACE", "BEADED", "CABBED", "DABBED", "ACCEDE",
            "DEEDED", "FEEDED", "BEEFED", "BADDED"
    ));

    private GstOtpParser() {}

    public static boolean isLikelyGstOtpEmail(String from, String subject) {
        String f = from == null ? "" : from.toLowerCase(Locale.ROOT);
        String s = subject == null ? "" : subject.toLowerCase(Locale.ROOT);

        boolean fromGst = f.contains("gst.gov.in")
                || f.contains("gstn")
                || f.contains("donotreply")
                || f.contains("noreply")
                || f.contains("no-reply");

        boolean otpSubject = s.contains("otp")
                || s.contains("one time password")
                || s.contains("evc")
                || s.contains("verification")
                || s.contains("validation");

        boolean gstSubject = s.contains("gst") || s.contains("evc") || s.contains("gstr");

        // Direct GST sender with OTP/verification subject, OR any forwarded email whose subject mentions GST + OTP/EVC/validation
        return (fromGst && otpSubject) || (gstSubject && otpSubject);
    }

    public static String stripHtml(String raw) {
        if (raw == null) return "";
        String text = raw
                .replaceAll("(?i)<style[^>]*>.*?</style>", " ")
                .replaceAll("(?i)<script[^>]*>.*?</script>", " ")
                .replaceAll("(?i)<br\\s*/?>", "\n")
                .replaceAll("(?i)</p>|</div>|</tr>|</li>", "\n")
                .replaceAll("<[^>]+>", " ")
                .replace("&nbsp;", " ")
                .replace("&amp;", "&")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&quot;", "\"")
                .replace("&#39;", "'");
        return text.replaceAll("[ \\t\\x0B\\f]+", " ").trim();
    }

    public static ParsedOtp parse(String from, String subject, String bodyText) {
        if (bodyText == null || bodyText.trim().isEmpty()) {
            return null;
        }
        String clean = stripHtml(bodyText);

        // Verify GST context if sender wasn't strictly gst.gov.in
        String combinedLower = ((from == null ? "" : from) + " " + (subject == null ? "" : subject) + " " + clean)
                .toLowerCase(Locale.ROOT);
        if (!combinedLower.contains("gst")
                && !combinedLower.contains("evc")
                && !combinedLower.contains("goods and services tax")
                && !combinedLower.contains("electronic verification")) {
            return null;
        }

        String otp = matchOtp(P_EVC_EXACT, clean);
        if (otp == null) otp = matchOtp(P_OTP_GENERAL, clean);
        if (otp == null) otp = matchOtp(P_OTP_COLON, clean);
        if (otp == null) otp = matchOtp(P_OTP_REVERSE, clean);
        if (otp == null) return null;

        otp = otp.toUpperCase(Locale.ROOT);

        String clientName = extractClientName(clean);
        String formRef = extractFormRef(subject, clean);
        return new ParsedOtp(otp, clientName, formRef);
    }

    private static String matchOtp(Pattern pattern, String text) {
        Matcher m = pattern.matcher(text);
        while (m.find()) {
            String candidate = m.group(1);
            if (isValidOtpCandidate(candidate)) {
                return candidate;
            }
        }
        return null;
    }

    private static boolean isValidOtpCandidate(String candidate) {
        if (candidate == null || candidate.length() != 6) return false;
        String up = candidate.toUpperCase(Locale.ROOT);
        if (COMMON_6CHAR_WORDS.contains(up)) return false;
        if (hasAtLeastOneDigit(candidate)) return true;
        // GST EVC OTPs can occasionally be 6 uppercase hex letters with no digits (e.g., FADEBC).
        // Require original text to be ALL UPPERCASE [A-F]{6} so lowercase English words like "hereby" are rejected.
        return isAllUppercaseHexLetters(candidate);
    }

    private static boolean hasAtLeastOneDigit(String s) {
        for (int i = 0; i < s.length(); i++) {
            if (Character.isDigit(s.charAt(i))) return true;
        }
        return false;
    }

    private static boolean isAllUppercaseHexLetters(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < 'A' || c > 'F') return false;
        }
        return true;
    }

    private static String extractClientName(String text) {
        Matcher m1 = P_CLIENT_NEXT_LINE.matcher(text);
        if (m1.find()) {
            String name = cleanName(m1.group(1));
            if (!name.isEmpty()) return name;
        }
        Matcher m2 = P_CLIENT_SAME_LINE.matcher(text);
        if (m2.find()) {
            String name = cleanName(m2.group(1));
            if (!name.isEmpty()) return name;
        }
        return "GST Taxpayer";
    }

    private static String cleanName(String raw) {
        if (raw == null) return "";
        String n = raw.replaceAll("[,.:]+$", "").trim();
        if (n.length() < 2) return "";
        String lower = n.toLowerCase(Locale.ROOT);
        if (lower.startsWith("this mail")
                || lower.startsWith("this email")
                || lower.startsWith("your ")
                || lower.startsWith("thank you")
                || lower.startsWith("thanks")
                || lower.startsWith("greetings")
                || lower.startsWith("please ")
                || lower.startsWith("we have")
                || lower.startsWith("with reference")
                || lower.startsWith("in reference")
                || lower.startsWith("otp ")
                || lower.startsWith("one time password")
                || lower.contains("applicant")
                || lower.contains("taxpayer")
                || lower.contains("electronic verification")
                || lower.contains("one time password")) {
            return "";
        }
        return n;
    }

    private static String extractFormRef(String subject, String text) {
        Matcher mForm = P_FORM_CODE.matcher(text);
        if (mForm.find()) {
            return mForm.group(1).toUpperCase(Locale.ROOT).replaceAll("\\s+", " ");
        }
        Matcher mRef = P_REFERENCE_LINE.matcher(text);
        if (mRef.find()) {
            String ref = mRef.group(1).trim();
            if (ref.length() > 36) ref = ref.substring(0, 36) + "…";
            return ref;
        }
        if (subject != null && !subject.trim().isEmpty()) {
            String s = subject.trim();
            if (s.toLowerCase(Locale.ROOT).contains("evc")) return "EVC Signature";
            if (s.toLowerCase(Locale.ROOT).contains("validation")) return "Email Validation OTP";
            return s.length() > 36 ? s.substring(0, 36) + "…" : s;
        }
        return "GST EVC OTP";
    }
}
