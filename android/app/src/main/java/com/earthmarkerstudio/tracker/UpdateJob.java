package com.earthmarkerstudio.tracker;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import java.io.IOException;
import java.util.concurrent.TimeUnit;

public final class UpdateJob extends JobService {
    static final String CHANNEL = "earth_tracker_updates";
    private static final int ID = 7302;
    private static final String LAST_ALERT = "last_update_alert";
    private Thread check;

    static void schedule(Context context) {
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel(
                CHANNEL, context.getString(R.string.app_updates), NotificationManager.IMPORTANCE_DEFAULT));
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        if (jobs.getPendingJob(ID) == null) {
            jobs.schedule(new JobInfo.Builder(ID, new ComponentName(context, UpdateJob.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(TimeUnit.HOURS.toMillis(6))
                    .setPersisted(true)
                    .build());
        }
    }

    static boolean alertsEnabled(NotificationManager manager) {
        return manager.areNotificationsEnabled()
                && manager.getNotificationChannel(CHANNEL).getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (!alertsEnabled(manager)) return false;
        check = new Thread(() -> {
            try {
                ApkRelease release = ApkRelease.latest();
                if (!Thread.currentThread().isInterrupted()) notifyIfNew(manager, release);
            } catch (IOException ignored) {
                // A failed check can wait until the next scheduled run.
            } finally {
                if (!Thread.currentThread().isInterrupted()) jobFinished(params, false);
            }
        }, "earth-tracker-update");
        check.start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        if (check != null) check.interrupt();
        return false;
    }

    private void notifyIfNew(NotificationManager manager, ApkRelease release) {
        if (!release.isNewerThan(BuildConfig.VERSION_NAME)) {
            manager.cancel(ID);
            return;
        }
        SharedPreferences prefs = TrackerPreferences.values(this);
        if (release.version.equals(prefs.getString(LAST_ALERT, null)) || !alertsEnabled(manager)) return;

        Intent intent = new Intent(this, UpdateActivity.class).putExtra(UpdateActivity.VERSION, release.version);
        PendingIntent download = PendingIntent.getActivity(this, ID, intent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notification = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_tracker_status)
                .setContentTitle(getString(R.string.update_available, release.version))
                .setContentText(getString(R.string.update_tap))
                .setContentIntent(download)
                .setAutoCancel(true)
                .build();
        manager.notify(ID, notification);
        prefs.edit().putString(LAST_ALERT, release.version).apply();
    }
}
