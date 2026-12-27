package com.earthmarkerstudio.tracker;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigInteger;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class ApkRelease {
    private static final String REPO = "Endogen/earth-globe";
    private static final String APK = "earth-tracker.apk";
    private static final Pattern TAG = Pattern.compile("(?:android-)?v?([0-9]{1,9}\\.[0-9]{1,9}\\.[0-9]{1,9})");
    private static final int MAX_BYTES = 64 * 1024 * 1024;

    final String version;
    private final String tag;
    private final String digest;
    private final long size;

    private ApkRelease(String tag, JSONObject asset) throws JSONException, IOException {
        Matcher match = TAG.matcher(tag);
        if (!match.matches()) throw new IOException("Unexpected release tag");
        this.tag = tag;
        version = match.group(1);
        size = asset.getLong("size");
        digest = asset.getString("digest");
        if (size <= 0 || size > MAX_BYTES || !digest.matches("sha256:[0-9a-f]{64}")) {
            throw new IOException("Invalid APK metadata");
        }
    }

    static ApkRelease latest() throws IOException {
        TrackerApiClient.Response response = TrackerApiClient.get(
                "https://api.github.com", "/repos/" + REPO + "/releases/latest", null, 15_000);
        if (!response.isSuccessful()) throw new IOException("Could not check GitHub for updates");
        return parse(response.body);
    }

    static ApkRelease parse(String body) throws IOException {
        try {
            JSONObject release = new JSONObject(body);
            JSONArray assets = release.getJSONArray("assets");
            for (int i = 0; i < assets.length(); i++) {
                JSONObject asset = assets.getJSONObject(i);
                if (APK.equals(asset.getString("name"))) {
                    return new ApkRelease(release.getString("tag_name"), asset);
                }
            }
        } catch (JSONException e) {
            throw new IOException("Could not read the GitHub release", e);
        }
        throw new IOException("Release has no APK");
    }

    String downloadUrl() {
        return "https://github.com/" + REPO + "/releases/download/" + tag + "/" + APK;
    }

    boolean isNewerThan(String installed) {
        String[] current = installed.split("\\.");
        String[] available = version.split("\\.");
        for (int i = 0; i < available.length; i++) {
            int difference = Integer.parseInt(available[i]) - Integer.parseInt(current[i]);
            if (difference != 0) return difference > 0;
        }
        return false;
    }

    void copyVerified(InputStream input, OutputStream output) throws IOException {
        MessageDigest sha;
        try {
            sha = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
        byte[] buffer = new byte[16384];
        long received = 0;
        int count;
        while ((count = input.read(buffer)) != -1) {
            received += count;
            if (received > size || Thread.currentThread().isInterrupted()) throw new IOException("Download stopped");
            sha.update(buffer, 0, count);
            output.write(buffer, 0, count);
        }
        String actual = String.format(Locale.ROOT, "sha256:%064x", new BigInteger(1, sha.digest()));
        if (received != size || !digest.equals(actual)) throw new IOException("APK verification failed");
    }
}
