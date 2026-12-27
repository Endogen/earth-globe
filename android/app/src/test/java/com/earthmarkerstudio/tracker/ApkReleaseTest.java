package com.earthmarkerstudio.tracker;

import static org.junit.Assert.*;

import org.junit.Test;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;

public final class ApkReleaseTest {
    private static final String RELEASE = "{\"tag_name\":\"android-v0.10.0\",\"assets\":["
            + "{\"name\":\"earth-tracker.apk.sha256\"},"
            + "{\"name\":\"earth-tracker.apk\",\"size\":3,\"digest\":"
            + "\"sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad\"}]}";

    @Test
    public void selectsTheActualApkAndComparesVersionsNumerically() throws Exception {
        ApkRelease release = ApkRelease.parse(RELEASE);
        assertEquals("0.10.0", release.version);
        assertEquals("https://github.com/Endogen/earth-globe/releases/download/android-v0.10.0/earth-tracker.apk",
                release.downloadUrl());
        assertTrue(release.isNewerThan("0.9.9"));
        assertTrue(release.isNewerThan("0.0.0"));
        assertFalse(release.isNewerThan("0.10.0"));
        assertFalse(release.isNewerThan("0.10.1"));
        assertFalse(release.isNewerThan("1.0.0"));
        assertTrue(ApkRelease.parse(RELEASE.replace("0.10.0", "1.0.0")).isNewerThan("0.99.99"));
        assertTrue(ApkRelease.parse(RELEASE.replace("0.10.0", "0.10.1")).isNewerThan("0.10.0"));
    }

    @Test
    public void rejectsUnexpectedReleases() {
        for (String invalid : new String[]{
                "{}",
                RELEASE.replace("android-v0.10.0", "../another"),
                RELEASE.replace("0.10.0", "0.10.0-beta"),
                RELEASE.replace("earth-tracker.apk", "other.apk"),
                RELEASE.replace("sha256:", "bad:"),
                RELEASE.replace("size\":3", "size\":0"),
                RELEASE.replace("size\":3", "size\":999999999")}) {
            assertThrows(IOException.class, () -> ApkRelease.parse(invalid));
        }
    }

    @Test
    public void verifiesTheExactSizeAndHashBeforeOfferingAnInstall() throws Exception {
        ApkRelease release = ApkRelease.parse(RELEASE);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        release.copyVerified(new ByteArrayInputStream("abc".getBytes()), out);
        assertArrayEquals("abc".getBytes(), out.toByteArray());
        for (String invalid : new String[]{"abd", "ab", "abcd"}) {
            assertThrows(IOException.class,
                    () -> release.copyVerified(new ByteArrayInputStream(invalid.getBytes()), out));
        }
    }
}
