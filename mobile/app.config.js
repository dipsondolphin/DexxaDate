const { apiOrigin, membershipBrowserUrl } = require('./security-policy.mjs');
const preview = process.env.EXPO_PUBLIC_LOCAL_PREVIEW === '1';
apiOrigin(process.env.EXPO_PUBLIC_API_URL, preview);
if (process.env.EXPO_PUBLIC_BILLING_WEB_ORIGIN) {
  membershipBrowserUrl(process.env.EXPO_PUBLIC_BILLING_WEB_ORIGIN, preview);
}
module.exports = {
  expo: {
    name: preview ? 'Solace Preview' : 'Solace', slug: 'solace', version: '0.3.0',
    orientation: 'portrait', userInterfaceStyle: 'dark', scheme: preview ? 'solace-preview' : 'solace',
    android: { package: preview ? 'com.dexxabyte.solace.preview' : 'com.dexxabyte.solace',
      versionCode: 3, allowBackup: false, predictiveBackGestureEnabled: true,permissions:['android.permission.CAMERA'],
      blockedPermissions: ['android.permission.RECORD_AUDIO', 'android.permission.READ_EXTERNAL_STORAGE', 'android.permission.WRITE_EXTERNAL_STORAGE', 'android.permission.READ_MEDIA_IMAGES', 'android.permission.READ_MEDIA_VIDEO', 'android.permission.SYSTEM_ALERT_WINDOW'] },
    plugins: ['expo-secure-store', 'expo-image', ['expo-splash-screen', { backgroundColor: '#100D17' }],
      ['./plugins/withSolaceAndroid', { preview }]],
  },
};
