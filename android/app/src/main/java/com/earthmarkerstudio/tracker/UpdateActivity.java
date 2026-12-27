package com.earthmarkerstudio.tracker;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.Button;
import android.widget.TextView;

import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class UpdateActivity extends Activity {
    static final String VERSION = "release_version";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private TextView status;
    private Button action;
    private Intent installer;
    private boolean resumed;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.activity_update);
        status = findViewById(R.id.update_status);
        action = findViewById(R.id.update_action);
        findViewById(R.id.update_close).setOnClickListener(view -> finish());
        check(getIntent().getStringExtra(VERSION));
    }

    private void check(String requestedVersion) {
        status.setText(R.string.checking_update);
        action.setVisibility(View.GONE);
        worker.execute(() -> {
            try {
                ApkRelease release = ApkRelease.latest();
                runOnUiThread(() -> showRelease(release, requestedVersion));
            } catch (IOException e) {
                runOnUiThread(() -> showError(R.string.check_failed));
            }
        });
    }

    private void showRelease(ApkRelease release, String requestedVersion) {
        if (isFinishing() || isDestroyed()) return;
        if (!release.isNewerThan(BuildConfig.VERSION_NAME)) {
            status.setText(getString(R.string.up_to_date, BuildConfig.VERSION_NAME));
        } else if (release.version.equals(requestedVersion)) {
            download(release);
        } else {
            status.setText(getString(R.string.update_available, release.version));
            showAction(R.string.download_update, () -> download(release));
        }
    }

    private void download(ApkRelease release) {
        status.setText(getString(R.string.downloading_update, release.version));
        action.setVisibility(View.GONE);
        worker.execute(() -> {
            try {
                Intent intent = ApkInstaller.prepare(getApplicationContext(), release);
                runOnUiThread(() -> {
                    installer = intent;
                    openInstaller();
                });
            } catch (IOException e) {
                runOnUiThread(() -> showError(R.string.download_failed));
            }
        });
    }

    private void openInstaller() {
        if (!resumed || installer == null || isFinishing()) return;
        try {
            startActivity(installer);
            finish();
        } catch (ActivityNotFoundException | SecurityException e) {
            installer = null;
            showError(R.string.install_failed);
        }
    }

    private void showError(int message) {
        status.setText(message);
        showAction(R.string.retry_update, () -> check(null));
    }

    private void showAction(int label, Runnable task) {
        action.setText(label);
        action.setOnClickListener(view -> task.run());
        action.setVisibility(View.VISIBLE);
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        openInstaller();
    }

    @Override
    protected void onPause() {
        resumed = false;
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        worker.shutdownNow();
        super.onDestroy();
    }
}
