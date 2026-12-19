package in.co.hnproperties.core;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

import androidx.annotation.NonNull;

public class DelegationService extends
        com.google.androidbrowserhelper.trusted.DelegationService {

    private static final String CHANNEL_ID = "hn_alerts_v2";

    @Override
    public void onCreate() {
        super.onCreate();
    }

    @Override
    public boolean onNotifyNotificationWithChannel(
            @NonNull String platformTag,
            int platformId,
            @NonNull Notification notification,
            @NonNull String channelName) {

        NotificationManager nm =
                (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) {
            return super.onNotifyNotificationWithChannel(
                    platformTag, platformId, notification, channelName);
        }

        Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID, "Alerts", NotificationManager.IMPORTANCE_HIGH);
                channel.setDescription("New leads, enquiries, listings and reminders");
                channel.enableVibration(true);
                channel.setVibrationPattern(new long[] {0, 200, 100, 200});
                channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                channel.setSound(sound, new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build());
                nm.createNotificationChannel(channel);
            }
        }

        Notification.Builder builder =
                Notification.Builder.recoverBuilder(this, notification)
                        .setPriority(Notification.PRIORITY_HIGH)
                        .setSound(sound)
                        .setDefaults(Notification.DEFAULT_ALL);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder.setChannelId(CHANNEL_ID);
        }

        nm.notify(platformTag, platformId, builder.build());
        return true;
    }
}