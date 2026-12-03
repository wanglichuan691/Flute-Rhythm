package cn.tempo.practice;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** Fixed destination relay: no mailbox credentials, arbitrary URLs or attachments. */
final class FeedbackSender {
    static final String RECIPIENT = "2904910858@qq.com";
    static final String ORIGIN = "https://appassets.androidplatform.net";
    private volatile HttpsURLConnection active;
    private volatile boolean cancelled;

    void cancel() {
        cancelled = true;
        HttpsURLConnection connection = active;
        if (connection != null) connection.disconnect();
    }

    String send(String text, String version, int sdk) {
        HttpsURLConnection connection = null;
        try {
            if (cancelled) return "cancelled";
            JSONObject body = new JSONObject();
            body.put("name", "笛韵节拍用户反馈");
            body.put("message", text);
            body.put("app_version", version);
            body.put("android_version", "API " + sdk);
            body.put("_subject", "笛韵节拍｜用户反馈");
            body.put("_url", ORIGIN + "/index.html");
            byte[] data = body.toString().getBytes("UTF-8");
            connection = (HttpsURLConnection) new URL("https://formsubmit.co/ajax/" + RECIPIENT).openConnection();
            active = connection;
            if (cancelled) return "cancelled";
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(12000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("User-Agent", "DiziRhythm/" + version);
            connection.setRequestProperty("Origin", ORIGIN);
            connection.setRequestProperty("Referer", ORIGIN + "/index.html");
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(data.length);
            try (OutputStream output = connection.getOutputStream()) { output.write(data); }
            if (cancelled) return "cancelled";
            int status = connection.getResponseCode();
            if (status == 429) return "rate_limited";
            if (status != 200) return "failed";
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            try (InputStream input = connection.getInputStream()) {
                byte[] chunk = new byte[1024]; int count;
                while ((count = input.read(chunk)) != -1) {
                    if (cancelled) return "cancelled";
                    if (buffer.size() + count > 16384) return "failed";
                    buffer.write(chunk, 0, count);
                }
            }
            return cancelled ? "cancelled" : decode(buffer.toString("UTF-8"));
        } catch (Exception error) {
            // Do not log feedback contents or claim delivery on timeout / malformed replies.
            return cancelled ? "cancelled" : "uncertain";
        } finally {
            if (connection != null) connection.disconnect();
            active = null;
        }
    }

    static String decode(String json) throws Exception {
        JSONObject result = new JSONObject(json);
        Object success = result.opt("success");
        // The service returns "true" / "false" strings as well as JSON booleans.
        if (Boolean.TRUE.equals(success) || "true".equals(success)) return "sent";
        String message = result.optString("message", "").toLowerCase(java.util.Locale.ROOT);
        if (message.contains("activat")) return "activation";
        return "failed";
    }
}
