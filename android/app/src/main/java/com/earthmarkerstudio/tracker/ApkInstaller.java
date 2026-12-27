package com.earthmarkerstudio.tracker;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.Arrays;

final class ApkInstaller {
    private ApkInstaller() {}

    static Intent prepare(Context context, ApkRelease release) throws IOException {
        File directory = new File(context.getCacheDir(), "updates");
        Files.createDirectories(directory.toPath());
        File partial = File.createTempFile("download-", ".apk", directory);
        File verified = new File(directory, "earth-tracker.apk");
        try {
            download(release, partial);
            verifyPackage(context, partial, release.version);
            Files.move(partial.toPath(), verified.toPath(), StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(partial.toPath());
        }
        Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".updates", verified);
        return new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }

    private static void download(ApkRelease release, File destination) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(release.downloadUrl()).openConnection();
        try {
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(30_000);
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK
                    || !"https".equals(connection.getURL().getProtocol())) {
                throw new IOException("Unable to download the GitHub release");
            }
            try (InputStream input = connection.getInputStream();
                 OutputStream output = Files.newOutputStream(destination.toPath())) {
                release.copyVerified(input, output);
            }
        } finally {
            connection.disconnect();
        }
    }

    @SuppressWarnings("deprecation")
    private static void verifyPackage(Context context, File apk, String version) throws IOException {
        PackageManager manager = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo candidate = manager.getPackageArchiveInfo(apk.getPath(), flags);
        if (candidate == null || !context.getPackageName().equals(candidate.packageName)
                || !version.equals(candidate.versionName)) {
            throw new IOException("Unexpected app or version");
        }
        try {
            PackageInfo installed = manager.getPackageInfo(context.getPackageName(), flags);
            Signature[] expected = signers(installed);
            if (code(candidate) <= code(installed) || expected.length == 0
                    || !Arrays.equals(expected, signers(candidate))) {
                throw new IOException("Incompatible update");
            }
        } catch (PackageManager.NameNotFoundException e) {
            throw new IOException(e);
        }
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return info.signingInfo == null ? new Signature[0] : info.signingInfo.getApkContentsSigners();
        }
        return info.signatures;
    }

    @SuppressWarnings("deprecation")
    private static long code(PackageInfo info) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
    }
}
